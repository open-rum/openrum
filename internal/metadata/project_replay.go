package metadata

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"

	"openrum/internal/replay"
)

// ProjectReplayRepository reads and writes a project's Session Replay settings.
type ProjectReplayRepository struct{ database *sql.DB }

func NewProjectReplayRepository(database *sql.DB) *ProjectReplayRepository {
	return &ProjectReplayRepository{database: database}
}

func (repository *ProjectReplayRepository) Get(ctx context.Context, projectID uuid.UUID) (replay.Settings, error) {
	document, err := readProjectDocument(ctx, repository.database, projectID, columnReplaySettings)
	if err != nil {
		return replay.Settings{}, err
	}
	return decodeReplaySettings(document)
}

// Update replaces the Session Replay settings for a project and bumps
// sdk_config_version so connected browsers pick up changes promptly.
func (repository *ProjectReplayRepository) Update(
	ctx context.Context,
	actorID, projectID uuid.UUID,
	settings replay.Settings,
) (replay.Settings, error) {
	settings = settings.Normalize()
	if err := settings.Validate(); err != nil {
		return replay.Settings{}, err
	}
	document, err := json.Marshal(settings)
	if err != nil {
		return replay.Settings{}, err
	}
	stored, err := writeProjectDocument(ctx, repository.database, actorID, projectID,
		columnReplaySettings, document, "project.replay_settings.updated", true)
	if err != nil {
		return replay.Settings{}, err
	}
	return decodeReplaySettings(stored)
}

func decodeReplaySettings(document []byte) (replay.Settings, error) {
	if len(document) == 0 {
		return replay.DefaultSettings(), nil
	}
	var settings replay.Settings
	if err := json.Unmarshal(document, &settings); err != nil {
		return replay.Settings{}, fmt.Errorf("decode session replay settings: %w", err)
	}
	return replay.NormalizeStored(settings), nil
}
