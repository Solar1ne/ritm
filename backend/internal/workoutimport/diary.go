package workoutimport

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"time"

	"rhythm/internal/rhythm"
)

// DecodeWorkouts gives the preview and the background worker the same stable
// identities and calendar dates, regardless of the process running the parser.
func DecodeWorkouts(ctx context.Context, content string, format Format, location *time.Location) ([]rhythm.Workout, error) {
	parsed, err := Parse(ctx, strings.NewReader(content), format, location)
	if err != nil {
		return nil, err
	}
	workouts := make([]rhythm.Workout, len(parsed))
	for i, item := range parsed {
		sum := sha256.Sum256([]byte(item.ExternalID))
		kind := item.Kind
		switch kind {
		case "running":
			kind = "run"
		case "walking":
			kind = "walk"
		}
		workouts[i] = rhythm.Workout{
			ID: hex.EncodeToString(sum[:]), Date: item.StartedAt.In(location).Format(time.DateOnly),
			StartedAt: item.StartedAt.UTC().Format(time.RFC3339Nano), Kind: kind,
			Source: string(format), Minutes: item.Duration.Minutes(), DistanceMeters: item.DistanceMeters,
		}
	}
	return workouts, nil
}
