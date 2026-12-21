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
	FieldFormula  FieldType = "formula"
)

// IsValid reports whether ft is a supported field type.
func (ft FieldType) IsValid() bool {
	switch ft {
	case FieldText, FieldTextarea, FieldNumber, FieldDate, FieldSelect, FieldBoolean, FieldFormula:
		return true
	default:
		return false
	}
}

// HighlightRule defines a conditional color highlight rule for a field.
type HighlightRule struct {
	Condition string `json:"condition"` // "eq"|"neq"|"contains"|"lt"|"lte"|"gt"|"gte"|"overdue"|"due_soon"|"empty"|"not_empty"
	Value     string `json:"value,omitempty"`
	Color     string `json:"color"` // "red"|"amber"|"green"|"blue"|"slate"
	Label     string `json:"label,omitempty"`
}

// Field describes one dynamic column defined by the user.
type Field struct {
	ID             string          `json:"id"`
	Name           string          `json:"name"`
	Type           FieldType       `json:"type"`
	Required       bool            `json:"required"`
	Options        []string        `json:"options,omitempty"`
	Prefix         string          `json:"prefix,omitempty"`
	Suffix         string          `json:"suffix,omitempty"`
	Formula        string          `json:"formula,omitempty"`
	HighlightRules []HighlightRule `json:"highlightRules,omitempty"`
	WipLimits      map[string]int  `json:"wipLimits,omitempty"`
	Order          int             `json:"order"`
	Archived       bool            `json:"archived,omitempty"`
	CreatedAt      time.Time       `json:"createdAt"`
	UpdatedAt      time.Time       `json:"updatedAt"`
}

// FieldInput carries metadata for creating or updating a field.
type FieldInput struct {
	Name           string          `json:"name"`
	Type           FieldType       `json:"type"`
	Required       bool            `json:"required"`
	Options        []string        `json:"options"`
	Prefix         string          `json:"prefix"`
	Suffix         string          `json:"suffix"`
	Formula        string          `json:"formula"`
	HighlightRules []HighlightRule `json:"highlightRules"`
	WipLimits      map[string]int  `json:"wipLimits"`
}

// Record holds one row in the active database keyed by immutable Field.ID.
type Record struct {
	ID                string         `json:"id"`
	Values            map[string]any `json:"values"`
	BoardOrder        float64        `json:"boardOrder,omitempty"`
	IgnoredDuplicates []string       `json:"ignoredDuplicates,omitempty"`
	CreatedAt         time.Time      `json:"createdAt"`
	UpdatedAt         time.Time      `json:"updatedAt"`
	CreatedBy         string         `json:"createdBy,omitempty"`
	CreatedByID       string         `json:"createdById,omitempty"`
	UpdatedBy         string         `json:"updatedBy,omitempty"`
	UpdatedByID       string         `json:"updatedById,omitempty"`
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

// FieldDiff captures the exact before/after value of one changed field in a record update.
type FieldDiff struct {
	FieldID   string `json:"fieldId"`
	FieldName string `json:"fieldName"`
	OldValue  any    `json:"oldValue"`
	NewValue  any    `json:"newValue"`
}

// ChangeEntry stores only the changed fields of a single record edit for lightweight history & revert.
type ChangeEntry struct {
	ID          string      `json:"id"`
	RecordID    string      `json:"recordId"`
	RecordLabel string      `json:"recordLabel"`
	ChangedAt   time.Time   `json:"changedAt"`
	ChangedBy   string      `json:"changedBy,omitempty"`
	Changes     []FieldDiff `json:"changes"`
}

// ChangesBackup stores field-level edit history in a separate backup file.
type ChangesBackup struct {
	SchemaVersion int           `json:"schemaVersion"`
	Items         []ChangeEntry `json:"items"`
}

// SavedFilter represents a user-saved search bar filter preset.
type SavedFilter struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	Query         string    `json:"query"`
	CreatorFilter string    `json:"creatorFilter,omitempty"` // "all" | "mine" | "others"
	CreatedAt     time.Time `json:"createdAt"`
	CreatedBy     string    `json:"createdBy,omitempty"`
}

// ActiveDatabase represents the on-disk active database JSON file.
type ActiveDatabase struct {
	SchemaVersion int           `json:"schemaVersion"`
	Fields        []Field       `json:"fields"`
	Records       []Record      `json:"records"`
	SavedFilters  []SavedFilter `json:"savedFilters,omitempty"`
}

// DailySnapshot represents a rolling daily or manual backup copy of the active database.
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

// Party role constants.
const (
	RoleEditor   = "editor"
	RoleReadOnly = "readonly"

	PartyReadOnlyID   = "party3"
	defaultParty3Name = "Megtekintő (csak olvasható)"
)

// PartyAuth holds one party's generic label, role, activity metadata, and PBKDF2 passcode credentials.
type PartyAuth struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Role         string    `json:"role,omitempty"`
	PasscodeHash string    `json:"passcodeHash"`
	PasscodeSalt string    `json:"passcodeSalt"`
	Iterations   int       `json:"iterations"`
	LastSeenAt   time.Time `json:"lastSeenAt,omitempty"`
	LastDevice   string    `json:"lastDevice,omitempty"`
	LastIP       string    `json:"lastIp,omitempty"`
}

// PartyInfo is the public/UI-safe view of a party without credential hashes.
type PartyInfo struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Role        string    `json:"role,omitempty"`
	HasPasscode bool      `json:"hasPasscode"`
	LastSeenAt  time.Time `json:"lastSeenAt,omitempty"`
	LastDevice  string    `json:"lastDevice,omitempty"`
	LastIP      string    `json:"lastIp,omitempty"`
}

// SetupInput carries first-launch database name and party passcode settings.
type SetupInput struct {
	AppName        string `json:"appName"`
	Party1Name     string `json:"party1Name"`
	Party1Passcode string `json:"party1Passcode"`
	Party2Enabled  bool   `json:"party2Enabled"`
	Party2Name     string `json:"party2Name"`
	Party2Passcode string `json:"party2Passcode"`
	Party3Enabled  bool   `json:"party3Enabled"`
	Party3Name     string `json:"party3Name"`
	Party3Passcode string `json:"party3Passcode"`
}

// UpdatePartiesInput carries party name, role enablement, and optional passcode updates.
type UpdatePartiesInput struct {
	CurrentPasscode   string `json:"currentPasscode"`
	Party1Name        string `json:"party1Name"`
	Party1NewPasscode string `json:"party1NewPasscode"`
	Party2Enabled     bool   `json:"party2Enabled"`
	Party2Name        string `json:"party2Name"`
	Party2NewPasscode string `json:"party2NewPasscode"`
	Party3Enabled     bool   `json:"party3Enabled"`
	Party3Name        string `json:"party3Name"`
	Party3NewPasscode string `json:"party3NewPasscode"`
}

// Session represents an authenticated browser connection bound to an AuthVersion.
type Session struct {
	ID             string    `json:"id"`
	AuthVersion    int64     `json:"authVersion"`
	PartyID        string    `json:"partyId,omitempty"`
	PartyName      string    `json:"partyName,omitempty"`
	Role           string    `json:"role,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
	LastSeenAt     time.Time `json:"lastSeenAt"`
	ExpiresAt      time.Time `json:"expiresAt"`
	ClientInfo     string    `json:"clientInfo,omitempty"`
	DeviceCategory string    `json:"deviceCategory,omitempty"`
	DeviceDetail   string    `json:"deviceDetail,omitempty"`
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
