package store

import "time"

// FieldType defines the supported column types for dynamic user-defined fields.
type FieldType string

const (
	FieldText     FieldType = "text"
	FieldTextarea FieldType = "textarea"
	FieldNumber   FieldType = "number"
	FieldDate     FieldType = "date"
	FieldSelect   FieldType = "select"
	FieldBoolean  FieldType = "boolean"
)

// IsValid reports whether ft is a supported field type.
func (ft FieldType) IsValid() bool {
	switch ft {
	case FieldText, FieldTextarea, FieldNumber, FieldDate, FieldSelect, FieldBoolean:
		return true
	default:
		return false
	}
}

// Field describes one dynamic column defined by the user.
type Field struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Type      FieldType `json:"type"`
	Required  bool      `json:"required"`
	Options   []string  `json:"options,omitempty"`
	Order     int       `json:"order"`
	Archived  bool      `json:"archived,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Record holds one row in the active database keyed by immutable Field.ID.
type Record struct {
	ID        string         `json:"id"`
	Values    map[string]any `json:"values"`
	CreatedAt time.Time      `json:"createdAt"`
	UpdatedAt time.Time      `json:"updatedAt"`
}

// FieldSnapshot captures field metadata at the time a record was soft-removed.
type FieldSnapshot struct {
	Name string    `json:"name"`
	Type FieldType `json:"type"`
}

// DeletedRecord stores a soft-removed record inside the separate backup store.
type DeletedRecord struct {
	ID            string                   `json:"id"`
	Values        map[string]any           `json:"values"`
	FieldSnapshot map[string]FieldSnapshot `json:"fieldSnapshot"`
	CreatedAt     time.Time                `json:"createdAt"`
	UpdatedAt     time.Time                `json:"updatedAt"`
	DeletedAt     time.Time                `json:"deletedAt"`
}

// ActiveDatabase represents the on-disk active database JSON file.
type ActiveDatabase struct {
	SchemaVersion int      `json:"schemaVersion"`
	Fields        []Field  `json:"fields"`
	Records       []Record `json:"records"`
}

// TrashBackup represents the separate worst-case backup JSON file for soft-removed records.
type TrashBackup struct {
	SchemaVersion int             `json:"schemaVersion"`
	Items         []DeletedRecord `json:"items"`
}

// Session represents an authenticated browser connection bound to an AuthVersion.
type Session struct {
	ID          string    `json:"id"`
	AuthVersion int64     `json:"authVersion"`
	CreatedAt   time.Time `json:"createdAt"`
	LastSeenAt  time.Time `json:"lastSeenAt"`
	ExpiresAt   time.Time `json:"expiresAt"`
	ClientInfo  string    `json:"clientInfo,omitempty"`
}

// AuthConfig represents the persisted authentication settings and active sessions.
type AuthConfig struct {
	AppName      string             `json:"appName,omitempty"`
	PasscodeHash string             `json:"passcodeHash"`
	PasscodeSalt string             `json:"passcodeSalt"`
	Iterations   int                `json:"iterations"`
	AuthVersion  int64              `json:"authVersion"`
	UpdatedAt    time.Time          `json:"updatedAt"`
	Sessions     map[string]Session `json:"sessions"`
}
