package metadata

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
)

var ErrInvalidEventReport = errors.New("invalid event report")

type EventReportRepository struct{ db *sql.DB }

func NewEventReportRepository(db *sql.DB) *EventReportRepository { return &EventReportRepository{db} }

type ReportField struct {
	ID    string `json:"id"`
	Alias string `json:"alias,omitempty"`
}
type EventReportConfig struct {
	Name     string              `json:"name"`
	Event    string              `json:"event"`
	Kind     string              `json:"kind"`
	Days     float64             `json:"days"`
	Fields   []ReportField       `json:"fields"`
	Filters  map[string]string   `json:"filters"`
	Excludes map[string][]string `json:"excludes,omitempty"`
	Chart    string              `json:"chart"`
	Metric   string              `json:"metric"`
	Rank     string              `json:"rank"`
	Sort     string              `json:"sort"`
	Asc      bool                `json:"asc"`
}
type EventReportItem struct {
	ID       uuid.UUID         `json:"id"`
	Revision int64             `json:"revision"`
	Shared   bool              `json:"shared"`
	Editable bool              `json:"editable"`
	Favorite bool              `json:"favorite"`
	Pinned   bool              `json:"pinned"`
	Report   EventReportConfig `json:"report"`
}
type EventLabel struct {
	Kind        string `json:"kind"`
	Event       string `json:"event"`
	DisplayName string `json:"displayName"`
	Description string `json:"description"`
	Revision    int64  `json:"revision"`
}
type EventLibrary struct {
	Items    []EventReportItem `json:"items"`
	Labels   []EventLabel      `json:"labels"`
	CanShare bool              `json:"canShare"`
	CanLabel bool              `json:"canLabel"`
	SavedID  *uuid.UUID        `json:"savedId,omitempty"`
}
type EventReportAction struct {
	Action   string            `json:"action"`
	ID       uuid.UUID         `json:"id"`
	Revision int64             `json:"revision"`
	Shared   bool              `json:"shared"`
	Favorite *bool             `json:"favorite"`
	Pinned   *bool             `json:"pinned"`
	Report   EventReportConfig `json:"report"`
	Label    EventLabel        `json:"label"`
	LegacyID string            `json:"legacyId"`
}

func validEventText(s string, n int) bool {
	return !strings.ContainsRune(s, 0) && utf8.RuneCountInString(s) <= n
}
func validEventIdentity(kind, name string) bool {
	switch kind {
	case "custom":
		return strings.TrimSpace(name) != "" && validEventText(name, 512)
	case "page_view", "navigation", "click":
		return name == kind
	}
	return false
}
func (c EventReportConfig) valid() bool {
	if !validEventIdentity(c.Kind, c.Event) || strings.TrimSpace(c.Name) == "" || !validEventText(c.Name, 48) || c.Days <= 0 || c.Days > 30 || len(c.Fields) > 55 || c.Filters == nil || len(c.Filters) > 12 || len(c.Excludes) > 12 {
		return false
	}
	switch c.Chart {
	case "area", "line", "stacked-bar", "donut", "ranking", "bar", "table":
	default:
		return false
	}
	dimension := func(k string) bool {
		return k == "country" || k == "browser" || k == "device" || k == "source" || strings.HasPrefix(k, "property:") && len(k) > 9 && validEventText(k, 256)
	}
	if !dimension(c.Rank) {
		return false
	}
	for k, v := range c.Filters {
		if !dimension(k) || !validEventText(v, 512) {
			return false
		}
	}
	for k, vs := range c.Excludes {
		if !dimension(k) || len(vs) > 20 {
			return false
		}
		for _, v := range vs {
			if !validEventText(v, 512) {
				return false
			}
		}
	}
	fields := map[string]bool{}
	measures := map[string]bool{}
	groups := 0
	for _, field := range c.Fields {
		k := field.ID
		if fields[k] || !validEventText(field.Alias, 128) || !validEventText(k, 256) {
			return false
		}
		fields[k] = true
		if dimension(k) {
			groups++
			continue
		}
		switch k {
		case "count", "users", "sessions", "perUser", "share":
			continue
		}
		agg, key, _ := strings.Cut(k, ".")
		if key == "" || c.Kind != "custom" {
			return false
		}
		switch agg {
		case "sum", "avg", "p95", "min", "max":
			measures[key] = true
		default:
			return false
		}
	}
	return groups > 0 && groups <= 10 && len(measures) <= 8 && fields[c.Sort] && fields[c.Metric] && !dimension(c.Metric) && c.Metric != "share"
}

// Every read and write is scoped by the authenticated membership. Serialize
// writes per member so two simultaneous pins cannot exceed the dashboard limit.
func (r *EventReportRepository) Library(ctx context.Context, user, project uuid.UUID, action *EventReportAction) (EventLibrary, error) {
	var out EventLibrary
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback() }()
	var role OrganizationRole
	access := `SELECT m.role FROM organization_members m JOIN projects p ON p.organization_id=m.organization_id
 WHERE p.id=$1 AND m.user_id=$2 AND p.status!='deleting'`
	if action != nil {
		access += " FOR UPDATE OF m"
	}
	err = tx.QueryRowContext(ctx, access, project, user).Scan(&role)
	if errors.Is(err, sql.ErrNoRows) {
		return out, ErrNotFound
	}
	if err != nil {
		return out, err
	}
	out.CanLabel = canManageProjectSettings(role)
	out.CanShare = out.CanLabel || role == RoleMember
	if action != nil {
		if err := out.apply(ctx, tx, user, project, *action); err != nil {
			return EventLibrary{}, err
		}
	}
	out.Items = []EventReportItem{}
	out.Labels = []EventLabel{}
	rows, err := tx.QueryContext(ctx, `SELECT r.id,r.revision,r.shared,coalesce(r.owner_id=$2,false),r.config,coalesce(f.favorite,false),coalesce(f.pinned,false)
 FROM event_reports r LEFT JOIN event_report_preferences f ON f.project_id=r.project_id AND f.report_id=r.id AND f.user_id=$2
 WHERE r.project_id=$1 AND (r.shared OR r.owner_id=$2) ORDER BY r.updated_at DESC,r.id`, project, user)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var item EventReportItem
		var own bool
		var raw []byte
		if err := rows.Scan(&item.ID, &item.Revision, &item.Shared, &own, &raw, &item.Favorite, &item.Pinned); err != nil {
			return out, err
		}
		item.Editable = own && !item.Shared || item.Shared && (out.CanLabel || own && out.CanShare)
		if err := json.Unmarshal(raw, &item.Report); err != nil {
			return out, err
		}
		out.Items = append(out.Items, item)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	labels, err := tx.QueryContext(ctx, `SELECT kind,event_name,display_name,description,revision FROM project_event_labels WHERE project_id=$1 ORDER BY kind,event_name`, project)
	if err != nil {
		return out, err
	}
	defer func() { _ = labels.Close() }()
	for labels.Next() {
		var l EventLabel
		if err := labels.Scan(&l.Kind, &l.Event, &l.DisplayName, &l.Description, &l.Revision); err != nil {
			return out, err
		}
		out.Labels = append(out.Labels, l)
	}
	if err := labels.Err(); err != nil {
		return out, err
	}
	return out, tx.Commit()
}

func (out *EventLibrary) apply(ctx context.Context, tx *sql.Tx, user, project uuid.UUID, a EventReportAction) error {
	if a.Action == "label" {
		if !out.CanLabel {
			return ErrForbidden
		}
		l := a.Label
		if !validEventIdentity(l.Kind, l.Event) || !validEventText(l.DisplayName, 60) || !validEventText(l.Description, 240) {
			return ErrInvalidEventReport
		}
		l.DisplayName = strings.TrimSpace(l.DisplayName)
		l.Description = strings.TrimSpace(l.Description)
		var res sql.Result
		var err error
		if l.Revision == 0 {
			res, err = tx.ExecContext(ctx, `INSERT INTO project_event_labels(project_id,kind,event_name,display_name,description) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, project, l.Kind, l.Event, l.DisplayName, l.Description)
		} else {
			res, err = tx.ExecContext(ctx, `UPDATE project_event_labels SET display_name=$4,description=$5,revision=revision+1 WHERE project_id=$1 AND kind=$2 AND event_name=$3 AND revision=$6`, project, l.Kind, l.Event, l.DisplayName, l.Description, l.Revision)
		}
		return changedEventReport(res, err)
	}
	if a.Action == "create" || a.Action == "import" {
		if !a.Report.valid() {
			return ErrInvalidEventReport
		}
		if a.Shared && (!out.CanShare || a.Action == "import") {
			return ErrForbidden
		}
		id := uuid.New()
		if a.Action == "import" {
			if a.LegacyID == "" || !validEventText(a.LegacyID, 80) {
				return ErrInvalidEventReport
			}
			id = uuid.NewSHA1(project, []byte(user.String()+":"+a.LegacyID))
		}
		config, err := json.Marshal(a.Report)
		if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO event_reports(project_id,id,owner_id,shared,config) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, project, id, user, a.Shared, config)
		if err != nil {
			return err
		}
		out.SavedID = &id
		if a.Action == "create" {
			return changedEventReport(res, nil)
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return err
		}
		a.ID = id
		a.Action = "preferences"
	}
	var shared, own bool
	var revision int64
	var kind, event string
	err := tx.QueryRowContext(ctx, `SELECT shared,coalesce(owner_id=$2,false),revision,coalesce(config->>'kind',''),coalesce(config->>'event','') FROM event_reports WHERE project_id=$1 AND id=$3 AND (shared OR owner_id=$2) FOR UPDATE`, project, user, a.ID).Scan(&shared, &own, &revision, &kind, &event)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if a.Action == "preferences" {
		if a.Pinned != nil && *a.Pinned {
			var count int
			if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM event_report_preferences WHERE project_id=$1 AND user_id=$2 AND pinned AND report_id<>$3`, project, user, a.ID).Scan(&count); err != nil {
				return err
			}
			if count >= 6 {
				return ErrDashboardLimitReached
			}
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO event_report_preferences(project_id,user_id,report_id,favorite,pinned) VALUES($1,$2,$3,coalesce($4::boolean,false),coalesce($5::boolean,false))
  ON CONFLICT(project_id,user_id,report_id) DO UPDATE SET favorite=coalesce($4,event_report_preferences.favorite),pinned=coalesce($5,event_report_preferences.pinned)`, project, user, a.ID, a.Favorite, a.Pinned)
		return err
	}
	if shared && !out.CanLabel && (!own || !out.CanShare) {
		return ErrForbidden
	}
	if revision != a.Revision {
		return ErrConfigVersionConflict
	}
	switch a.Action {
	case "delete":
		_, err = tx.ExecContext(ctx, `DELETE FROM event_reports WHERE project_id=$1 AND id=$2`, project, a.ID)
	case "update":
		if !a.Report.valid() {
			return ErrInvalidEventReport
		}
		config, marshalErr := json.Marshal(a.Report)
		if marshalErr != nil {
			return marshalErr
		}
		_, err = tx.ExecContext(ctx, `UPDATE event_reports SET config=$3,revision=revision+1,updated_at=now() WHERE project_id=$1 AND id=$2`, project, a.ID, config)
		out.SavedID = &a.ID
	default:
		return ErrInvalidEventReport
	}
	return err
}
func changedEventReport(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return ErrConfigVersionConflict
	}
	return err
}
