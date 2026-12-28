package metadata

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"openrum/internal/replay"
)

var ErrReplayQuotaExceeded = errors.New("session replay per-session quota exceeded")

type SessionReplay struct {
	ProjectID    uuid.UUID              `json:"projectId"`
	SessionID    uuid.UUID              `json:"sessionId"`
	Environment  string                 `json:"environment,omitempty"`
	Release      string                 `json:"release,omitempty"`
	Browser      string                 `json:"browser,omitempty"`
	OS           string                 `json:"os,omitempty"`
	DeviceType   string                 `json:"deviceType,omitempty"`
	InitialRoute string                 `json:"initialRoute,omitempty"`
	UserID       string                 `json:"userId,omitempty"`
	TriggerKind  replay.TriggerKind     `json:"triggerKind"`
	PrivacyMode  replay.PrivacyMode     `json:"privacyMode"`
	StartedAt    time.Time              `json:"startedAt"`
	EndedAt      time.Time              `json:"endedAt"`
	SegmentCount int                    `json:"segmentCount"`
	EventCount   int                    `json:"eventCount"`
	TotalBytes   int64                  `json:"totalBytes"`
	ExpiresAt    time.Time              `json:"expiresAt"`
	Segments     []SessionReplaySegment `json:"segments,omitempty"`
}

type SessionReplaySegment struct {
	ProjectID       uuid.UUID `json:"-"`
	SessionID       uuid.UUID `json:"-"`
	Seq             int       `json:"seq"`
	ObjectKey       string    `json:"-"`
	StartedAt       time.Time `json:"startedAt"`
	EndedAt         time.Time `json:"endedAt"`
	EventCount      int       `json:"eventCount"`
	CompressedBytes int       `json:"compressedBytes"`
	RawBytes        int       `json:"rawBytes"`
	HasFullSnapshot bool      `json:"hasFullSnapshot"`
}

type SessionReplaySummary struct {
	StartedAt    time.Time          `json:"startedAt"`
	EndedAt      time.Time          `json:"endedAt"`
	SegmentCount int                `json:"segmentCount"`
	EventCount   int                `json:"eventCount"`
	TotalBytes   int64              `json:"totalBytes"`
	TriggerKind  replay.TriggerKind `json:"triggerKind"`
	PrivacyMode  replay.PrivacyMode `json:"privacyMode"`
}

type RecordReplaySegmentInput struct {
	ProjectID       uuid.UUID
	SessionID       uuid.UUID
	Seq             int
	ObjectKey       string
	Environment     string
	Release         string
	Browser         string
	OS              string
	DeviceType      string
	InitialRoute    string
	UserID          string
	TriggerKind     replay.TriggerKind
	PrivacyMode     replay.PrivacyMode
	StartedAt       time.Time
	EndedAt         time.Time
	EventCount      int
	CompressedBytes int
	RawBytes        int
	HasFullSnapshot bool
	ExpiresAt       time.Time
}

type RecordReplaySegmentResult struct {
	Inserted bool
}

type ReplaySessionFilter struct {
	ProjectID   uuid.UUID
	From        time.Time
	To          time.Time
	Environment string
	Release     string
	Browser     string
	DeviceType  string
	Search      string
	Limit       int
	Offset      int
}

type ReplaySessionIDPage struct {
	SessionIDs []uuid.UUID
	HasMore    bool
}

type ExpiredReplay struct {
	ProjectID  uuid.UUID
	SessionID  uuid.UUID
	ObjectKeys []string
}

type ReplayRepository struct{ database *sql.DB }

func NewReplayRepository(database *sql.DB) *ReplayRepository {
	return &ReplayRepository{database: database}
}

// SegmentExists checks whether (projectID, sessionID, seq) has already been
// recorded, allowing ingest to skip redundant object storage writes on retries.
func (repository *ReplayRepository) SegmentExists(ctx context.Context, projectID, sessionID uuid.UUID, seq int) (bool, error) {
	var exists bool
	err := repository.database.QueryRowContext(ctx,
		`SELECT EXISTS(
			SELECT 1 FROM session_replay_segments
			WHERE project_id=$1 AND session_id=$2 AND seq=$3
		)`, projectID, sessionID, seq).Scan(&exists)
	return exists, err
}

// CheckSessionQuota verifies whether a session still has room for one more
// segment before writing bytes to object storage.
func (repository *ReplayRepository) CheckSessionQuota(ctx context.Context, projectID, sessionID uuid.UUID, incomingCompressedBytes int) error {
	var segmentCount int
	var totalBytes int64
	err := repository.database.QueryRowContext(ctx,
		`SELECT segment_count, total_bytes FROM session_replays WHERE project_id=$1 AND session_id=$2`,
		projectID, sessionID).Scan(&segmentCount, &totalBytes)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if segmentCount >= replay.MaxSegmentsPerSession ||
		totalBytes+int64(incomingCompressedBytes) > replay.MaxCompressedBytesPerSession {
		return ErrReplayQuotaExceeded
	}
	return nil
}

// RecordSegment atomically upserts the session_replays row and records one
// segment idempotently. Duplicate (project_id, session_id, seq) returns
// Inserted=false with nil error.
func (repository *ReplayRepository) RecordSegment(ctx context.Context, input RecordReplaySegmentInput) (RecordReplaySegmentResult, error) {
	tx, err := repository.database.BeginTx(ctx, nil)
	if err != nil {
		return RecordReplaySegmentResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO session_replays (
			project_id, session_id, environment, release, browser, os, device_type,
			initial_route, user_id, trigger_kind, privacy_mode,
			started_at, ended_at, segment_count, event_count, total_bytes, expires_at
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7,
			$8, $9, $10, $11,
			$12, $13, 0, 0, 0, $14
		)
		ON CONFLICT (project_id, session_id) DO UPDATE SET
			environment = CASE WHEN session_replays.environment = '' THEN EXCLUDED.environment ELSE session_replays.environment END,
			release = CASE WHEN session_replays.release = '' THEN EXCLUDED.release ELSE session_replays.release END,
			browser = CASE WHEN session_replays.browser = '' THEN EXCLUDED.browser ELSE session_replays.browser END,
			os = CASE WHEN session_replays.os = '' THEN EXCLUDED.os ELSE session_replays.os END,
			device_type = CASE WHEN session_replays.device_type = '' THEN EXCLUDED.device_type ELSE session_replays.device_type END,
			initial_route = CASE WHEN session_replays.initial_route = '' THEN EXCLUDED.initial_route ELSE session_replays.initial_route END,
			user_id = CASE WHEN session_replays.user_id = '' THEN EXCLUDED.user_id ELSE session_replays.user_id END,
			started_at = LEAST(session_replays.started_at, EXCLUDED.started_at),
			ended_at = GREATEST(session_replays.ended_at, EXCLUDED.ended_at),
			expires_at = GREATEST(session_replays.expires_at, EXCLUDED.expires_at),
			updated_at = now()
	`, input.ProjectID, input.SessionID, input.Environment, input.Release, input.Browser, input.OS, input.DeviceType,
		input.InitialRoute, input.UserID, string(input.TriggerKind), string(input.PrivacyMode),
		input.StartedAt.UTC(), input.EndedAt.UTC(), input.ExpiresAt.UTC()); err != nil {
		return RecordReplaySegmentResult{}, fmt.Errorf("upsert session replay: %w", err)
	}

	var segmentCount int
	var totalBytes int64
	if err := tx.QueryRowContext(ctx,
		`SELECT segment_count, total_bytes FROM session_replays WHERE project_id=$1 AND session_id=$2 FOR UPDATE`,
		input.ProjectID, input.SessionID).Scan(&segmentCount, &totalBytes); err != nil {
		return RecordReplaySegmentResult{}, fmt.Errorf("lock session replay: %w", err)
	}

	var insertedSeq int
	err = tx.QueryRowContext(ctx, `
		INSERT INTO session_replay_segments (
			project_id, session_id, seq, object_key, started_at, ended_at,
			event_count, compressed_bytes, raw_bytes, has_full_snapshot
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (project_id, session_id, seq) DO NOTHING
		RETURNING seq
	`, input.ProjectID, input.SessionID, input.Seq, input.ObjectKey, input.StartedAt.UTC(), input.EndedAt.UTC(),
		input.EventCount, input.CompressedBytes, input.RawBytes, input.HasFullSnapshot).Scan(&insertedSeq)
	if errors.Is(err, sql.ErrNoRows) {
		if err := tx.Commit(); err != nil {
			return RecordReplaySegmentResult{}, err
		}
		return RecordReplaySegmentResult{Inserted: false}, nil
	}
	if err != nil {
		return RecordReplaySegmentResult{}, fmt.Errorf("insert replay segment: %w", err)
	}

	if segmentCount >= replay.MaxSegmentsPerSession ||
		totalBytes+int64(input.CompressedBytes) > replay.MaxCompressedBytesPerSession {
		return RecordReplaySegmentResult{}, ErrReplayQuotaExceeded
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE session_replays
		SET segment_count = segment_count + 1,
		    event_count = event_count + $3,
		    total_bytes = total_bytes + $4,
		    updated_at = now()
		WHERE project_id = $1 AND session_id = $2
	`, input.ProjectID, input.SessionID, input.EventCount, input.CompressedBytes); err != nil {
		return RecordReplaySegmentResult{}, fmt.Errorf("update replay counters: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return RecordReplaySegmentResult{}, err
	}
	return RecordReplaySegmentResult{Inserted: true}, nil
}

// Get loads one session's replay metadata and ordered segment manifest.
func (repository *ReplayRepository) Get(ctx context.Context, projectID, sessionID uuid.UUID) (SessionReplay, error) {
	var record SessionReplay
	var triggerKind, privacyMode string
	err := repository.database.QueryRowContext(ctx, `
		SELECT project_id, session_id, environment, release, browser, os, device_type,
		       initial_route, user_id, trigger_kind, privacy_mode,
		       started_at, ended_at, segment_count, event_count, total_bytes, expires_at
		FROM session_replays
		WHERE project_id=$1 AND session_id=$2 AND segment_count > 0
	`, projectID, sessionID).Scan(
		&record.ProjectID, &record.SessionID, &record.Environment, &record.Release, &record.Browser, &record.OS, &record.DeviceType,
		&record.InitialRoute, &record.UserID, &triggerKind, &privacyMode,
		&record.StartedAt, &record.EndedAt, &record.SegmentCount, &record.EventCount, &record.TotalBytes, &record.ExpiresAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return SessionReplay{}, ErrNotFound
	}
	if err != nil {
		return SessionReplay{}, err
	}
	record.TriggerKind = replay.TriggerKind(triggerKind)
	record.PrivacyMode = replay.PrivacyMode(privacyMode)
	record.StartedAt = record.StartedAt.UTC()
	record.EndedAt = record.EndedAt.UTC()
	record.ExpiresAt = record.ExpiresAt.UTC()

	rows, err := repository.database.QueryContext(ctx, `
		SELECT project_id, session_id, seq, object_key, started_at, ended_at,
		       event_count, compressed_bytes, raw_bytes, has_full_snapshot
		FROM session_replay_segments
		WHERE project_id=$1 AND session_id=$2
		ORDER BY seq ASC
	`, projectID, sessionID)
	if err != nil {
		return SessionReplay{}, err
	}
	defer func() { _ = rows.Close() }()

	record.Segments = []SessionReplaySegment{}
	for rows.Next() {
		var seg SessionReplaySegment
		if err := rows.Scan(
			&seg.ProjectID, &seg.SessionID, &seg.Seq, &seg.ObjectKey, &seg.StartedAt, &seg.EndedAt,
			&seg.EventCount, &seg.CompressedBytes, &seg.RawBytes, &seg.HasFullSnapshot,
		); err != nil {
			return SessionReplay{}, err
		}
		seg.StartedAt = seg.StartedAt.UTC()
		seg.EndedAt = seg.EndedAt.UTC()
		record.Segments = append(record.Segments, seg)
	}
	if err := rows.Err(); err != nil {
		return SessionReplay{}, err
	}
	return record, nil
}

func (repository *ReplayRepository) GetSegment(ctx context.Context, projectID, sessionID uuid.UUID, seq int) (SessionReplaySegment, error) {
	var seg SessionReplaySegment
	err := repository.database.QueryRowContext(ctx, `
		SELECT project_id, session_id, seq, object_key, started_at, ended_at,
		       event_count, compressed_bytes, raw_bytes, has_full_snapshot
		FROM session_replay_segments
		WHERE project_id=$1 AND session_id=$2 AND seq=$3
	`, projectID, sessionID, seq).Scan(
		&seg.ProjectID, &seg.SessionID, &seg.Seq, &seg.ObjectKey, &seg.StartedAt, &seg.EndedAt,
		&seg.EventCount, &seg.CompressedBytes, &seg.RawBytes, &seg.HasFullSnapshot,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return SessionReplaySegment{}, ErrNotFound
	}
	if err != nil {
		return SessionReplaySegment{}, err
	}
	seg.StartedAt = seg.StartedAt.UTC()
	seg.EndedAt = seg.EndedAt.UTC()
	return seg, nil
}

func (repository *ReplayRepository) Summary(ctx context.Context, projectID, sessionID uuid.UUID) (*SessionReplaySummary, error) {
	var summary SessionReplaySummary
	var triggerKind, privacyMode string
	err := repository.database.QueryRowContext(ctx, `
		SELECT started_at, ended_at, segment_count, event_count, total_bytes, trigger_kind, privacy_mode
		FROM session_replays
		WHERE project_id=$1 AND session_id=$2 AND segment_count > 0
	`, projectID, sessionID).Scan(
		&summary.StartedAt, &summary.EndedAt, &summary.SegmentCount, &summary.EventCount, &summary.TotalBytes,
		&triggerKind, &privacyMode,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	summary.StartedAt = summary.StartedAt.UTC()
	summary.EndedAt = summary.EndedAt.UTC()
	summary.TriggerKind = replay.TriggerKind(triggerKind)
	summary.PrivacyMode = replay.PrivacyMode(privacyMode)
	return &summary, nil
}

func (repository *ReplayRepository) HasReplayBatch(ctx context.Context, projectID uuid.UUID, sessionIDs []uuid.UUID) (map[uuid.UUID]bool, error) {
	result := make(map[uuid.UUID]bool, len(sessionIDs))
	if len(sessionIDs) == 0 {
		return result, nil
	}
	rows, err := repository.database.QueryContext(ctx, `
		SELECT session_id
		FROM session_replays
		WHERE project_id=$1 AND segment_count > 0 AND session_id = ANY($2)
	`, projectID, sessionIDs)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		result[id] = true
	}
	return result, rows.Err()
}

// ListSessionIDs returns session IDs with replays matching time range and optional
// metadata filters, ordered by most recent replay activity first.
func (repository *ReplayRepository) ListSessionIDs(ctx context.Context, filter ReplaySessionFilter) (ReplaySessionIDPage, error) {
	limit := filter.Limit
	if limit <= 0 {
		limit = 50
	}
	offset := filter.Offset
	if offset < 0 {
		offset = 0
	}
	conditions := []string{
		"project_id = $1",
		"segment_count > 0",
		"ended_at >= $2",
		"started_at <= $3",
	}
	args := []any{filter.ProjectID, filter.From.UTC(), filter.To.UTC()}
	nextArg := func(value any) string {
		args = append(args, value)
		return fmt.Sprintf("$%d", len(args))
	}
	if filter.Environment != "" {
		conditions = append(conditions, "environment = "+nextArg(filter.Environment))
	}
	if filter.Release != "" {
		conditions = append(conditions, "release = "+nextArg(filter.Release))
	}
	if filter.Browser != "" {
		conditions = append(conditions, "browser = "+nextArg(filter.Browser))
	}
	if filter.DeviceType != "" {
		conditions = append(conditions, "device_type = "+nextArg(filter.DeviceType))
	}
	if search := strings.TrimSpace(filter.Search); search != "" {
		pattern := "%" + strings.ToLower(search) + "%"
		placeholder := nextArg(pattern)
		conditions = append(conditions, fmt.Sprintf(
			"(lower(session_id::text) LIKE %s OR lower(user_id) LIKE %s OR lower(initial_route) LIKE %s)",
			placeholder, placeholder, placeholder,
		))
	}

	limitPlaceholder := nextArg(limit + 1)
	offsetPlaceholder := nextArg(offset)
	query := fmt.Sprintf(`
		SELECT session_id
		FROM session_replays
		WHERE %s
		ORDER BY ended_at DESC, session_id DESC
		LIMIT %s OFFSET %s
	`, strings.Join(conditions, " AND "), limitPlaceholder, offsetPlaceholder)

	rows, err := repository.database.QueryContext(ctx, query, args...)
	if err != nil {
		return ReplaySessionIDPage{}, err
	}
	defer func() { _ = rows.Close() }()

	ids := make([]uuid.UUID, 0, limit)
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return ReplaySessionIDPage{}, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return ReplaySessionIDPage{}, err
	}
	hasMore := len(ids) > limit
	if hasMore {
		ids = ids[:limit]
	}
	return ReplaySessionIDPage{SessionIDs: ids, HasMore: hasMore}, nil
}

// ListExpired returns up to limit expired replays together with their segment object keys.
func (repository *ReplayRepository) ListExpired(ctx context.Context, now time.Time, limit int) ([]ExpiredReplay, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := repository.database.QueryContext(ctx, `
		SELECT r.project_id, r.session_id,
		       COALESCE(json_agg(s.object_key ORDER BY s.seq) FILTER (WHERE s.object_key IS NOT NULL), '[]'::json)
		FROM (
			SELECT project_id, session_id
			FROM session_replays
			WHERE expires_at <= $1
			ORDER BY expires_at ASC
			LIMIT $2
		) r
		LEFT JOIN session_replay_segments s
		  ON s.project_id = r.project_id AND s.session_id = r.session_id
		GROUP BY r.project_id, r.session_id
	`, now.UTC(), limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var expired []ExpiredReplay
	for rows.Next() {
		var item ExpiredReplay
		var rawKeys []byte
		if err := rows.Scan(&item.ProjectID, &item.SessionID, &rawKeys); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(rawKeys, &item.ObjectKeys); err != nil {
			return nil, fmt.Errorf("decode expired replay object keys: %w", err)
		}
		expired = append(expired, item)
	}
	return expired, rows.Err()
}

func (repository *ReplayRepository) Delete(ctx context.Context, projectID, sessionID uuid.UUID) error {
	_, err := repository.database.ExecContext(ctx,
		`DELETE FROM session_replays WHERE project_id=$1 AND session_id=$2`,
		projectID, sessionID)
	return err
}

func (repository *ReplayRepository) ListProjectObjectKeys(ctx context.Context, projectID uuid.UUID) ([]string, error) {
	rows, err := repository.database.QueryContext(ctx, `
		SELECT object_key
		FROM session_replay_segments
		WHERE project_id=$1
		ORDER BY session_id ASC, seq ASC
	`, projectID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var keys []string
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}

func (repository *ReplayRepository) DeleteProjectReplays(ctx context.Context, projectID uuid.UUID) error {
	_, err := repository.database.ExecContext(ctx, `DELETE FROM session_replays WHERE project_id=$1`, projectID)
	return err
}
