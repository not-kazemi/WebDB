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
	CreatedBy string         `json:"createdBy,omitempty"`
	UpdatedBy string         `json:"updatedBy,omitempty"`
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
	CreatedBy     string                   `json:"createdBy,omitempty"`
	UpdatedBy     string                   `json:"updatedBy,omitempty"`
	DeletedBy     string                   `json:"deletedBy,omitempty"`
}

// ActiveDatabase represents the on-disk active database JSON file.
type ActiveDatabase struct {
	SchemaVersion int      `json:"schemaVersion"`
	Fields        []Field  `json:"fields"`
	Records       []Record `json:"records"`
}

// DailySnapshot represents a rolling daily backup copy of the active database.
type DailySnapshot struct {
	SchemaVersion int      `json:"schemaVersion"`
	BackupDate    string   `json:"backupDate"`
	CreatedAt     string   `json:"createdAt"`
	Fields        []Field  `json:"fields"`
	Records       []Record `json:"records"`
	TrashCount    int      `json:"trashCount"`
}

// TrashBackup represents the separate worst-case backup JSON file for soft-removed records.
type TrashBackup struct {
	SchemaVersion int             `json:"schemaVersion"`
	Items         []DeletedRecord `json:"items"`
}

// PartyAuth holds one party's generic label and PBKDF2 passcode credentials.
type PartyAuth struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	PasscodeHash string `json:"passcodeHash"`
	PasscodeSalt string `json:"passcodeSalt"`
	Iterations   int    `json:"iterations"`
}

// PartyInfo is the public/UI-safe view of a party without credential hashes.
type PartyInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	HasPasscode bool   `json:"hasPasscode"`
}

// SetupInput carries first-launch database name and party passcode settings.
type SetupInput struct {
	AppName        string `json:"appName"`
	Party1Name     string `json:"party1Name"`
	Party1Passcode string `json:"party1Passcode"`
	Party2Enabled  bool   `json:"party2Enabled"`
	Party2Name     string `json:"party2Name"`
	Party2Passcode string `json:"party2Passcode"`
}

// UpdatePartiesInput carries party name and optional passcode updates.
type UpdatePartiesInput struct {
	CurrentPasscode   string `json:"currentPasscode"`
	Party1Name        string `json:"party1Name"`
	Party1NewPasscode string `json:"party1NewPasscode"`
	Party2Enabled     bool   `json:"party2Enabled"`
	Party2Name        string `json:"party2Name"`
	Party2NewPasscode string `json:"party2NewPasscode"`
}

// Session represents an authenticated browser connection bound to an AuthVersion.
type Session struct {
	ID          string    `json:"id"`
	AuthVersion int64     `json:"authVersion"`
	PartyID     string    `json:"partyId,omitempty"`
	PartyName   string    `json:"partyName,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
	LastSeenAt  time.Time `json:"lastSeenAt"`
	ExpiresAt   time.Time `json:"expiresAt"`
	ClientInfo  string    `json:"clientInfo,omitempty"`
}

// AuthConfig represents the persisted authentication settings and active sessions.
type AuthConfig struct {
	AppName string      `json:"appName,omitempty"`
	Parties []PartyAuth `json:"parties,omitempty"`
	// Legacy single-passcode fields kept solely for automatic migration on Open.
	PasscodeHash string             `json:"passcodeHash,omitempty"`
	PasscodeSalt string             `json:"passcodeSalt,omitempty"`
	Iterations   int                `json:"iterations,omitempty"`
	AuthVersion  int64              `json:"authVersion"`
	UpdatedAt    time.Time          `json:"updatedAt"`
	Sessions     map[string]Session `json:"sessions"`
}
