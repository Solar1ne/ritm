package social

import (
	"bytes"
	"encoding/json"
)

// Zero is a valid latitude and longitude; an omitted coordinate would silently
// place an incomplete gym off the coast of Africa.
func (p *Place) UnmarshalJSON(data []byte) error {
	var input struct {
		ID   string   `json:"id"`
		Name string   `json:"name"`
		Lat  *float64 `json:"lat"`
		Lon  *float64 `json:"lon"`
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return err
	}
	if input.Lat == nil || input.Lon == nil {
		return ErrInvalid
	}
	*p = Place{ID: input.ID, Name: input.Name, Lat: *input.Lat, Lon: *input.Lon}
	return nil
}
