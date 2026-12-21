package realtime

import (
	"sort"
	"sync"
	"time"
)

const defaultEditingTTL = 45 * time.Second

// OnlineSession describes an active authenticated SSE connection.
type OnlineSession struct {
	SessionID      string    `json:"sessionId"`
	PartyID        string    `json:"partyId"`
	PartyName      string    `json:"partyName"`
	Role           string    `json:"role"`
	DeviceCategory string    `json:"deviceCategory"`
	DeviceDetail   string    `json:"deviceDetail"`
	ClientIP       string    `json:"clientIp"`
	ConnectedAt    time.Time `json:"connectedAt"`
	LastActivityAt time.Time `json:"lastActivityAt"`
}

// EditingState tracks a user actively editing a record or field.
type EditingState struct {
	SessionID      string    `json:"sessionId"`
	PartyID        string    `json:"partyId"`
	PartyName      string    `json:"partyName"`
	DeviceCategory string    `json:"deviceCategory"`
	DeviceDetail   string    `json:"deviceDetail"`
	TargetType     string    `json:"targetType"` // "record" | "field"
	TargetID       string    `json:"targetId"`
	TargetLabel    string    `json:"targetLabel"`
	StartedAt      time.Time `json:"startedAt"`
	ExpiresAt      time.Time `json:"expiresAt"`
}

// PresenceSnapshot represents deduplicated online users and active editors.
type PresenceSnapshot struct {
	Online  []OnlineSession `json:"online"`
	Editing []EditingState  `json:"editing"`
}

// PresenceTracker tracks connected SSE sessions and live editing locks/indicators.
type PresenceTracker struct {
	mu      sync.Mutex
	online  map[uint64]OnlineSession
	editing map[string]EditingState // keyed by SessionID
}

// NewPresenceTracker constructs an empty presence tracker.
func NewPresenceTracker() *PresenceTracker {
	return &PresenceTracker{
		online:  make(map[uint64]OnlineSession),
		editing: make(map[string]EditingState),
	}
}

// RegisterOnline binds a realtime subscription ID to an authenticated session.
func (p *PresenceTracker) RegisterOnline(subID uint64, info OnlineSession) {
	if p == nil {
		return
	}
	now := time.Now().UTC()
	if info.ConnectedAt.IsZero() {
		info.ConnectedAt = now
	}
	if info.LastActivityAt.IsZero() {
		info.LastActivityAt = now
	}
	p.mu.Lock()
	p.online[subID] = info
	p.mu.Unlock()
}

// UnregisterOnline removes a subscription ID and clears editing state if no other tab for that session remains connected.
func (p *PresenceTracker) UnregisterOnline(subID uint64) bool {
	if p == nil {
		return false
	}
	p.mu.Lock()
	defer p.mu.Unlock()

	info, ok := p.online[subID]
	if !ok {
		return false
	}
	delete(p.online, subID)

	if info.SessionID == "" {
		return false
	}
	for _, other := range p.online {
		if other.SessionID == info.SessionID {
			return false
		}
	}
	if _, had := p.editing[info.SessionID]; had {
		delete(p.editing, info.SessionID)
		return true
	}
	return false
}

// SetEditing sets or clears the live editing status for a session with a 45-second TTL.
func (p *PresenceTracker) SetEditing(sessionID string, st *EditingState) {
	if p == nil || sessionID == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if st == nil {
		delete(p.editing, sessionID)
		return
	}
	now := time.Now().UTC()
	copySt := *st
	copySt.SessionID = sessionID
	if copySt.StartedAt.IsZero() {
		copySt.StartedAt = now
	}
	copySt.ExpiresAt = now.Add(defaultEditingTTL)
	p.editing[sessionID] = copySt
}

// ClearSession removes any editing indicator for sessionID.
func (p *PresenceTracker) ClearSession(sessionID string) {
	if p == nil || sessionID == "" {
		return
	}
	p.mu.Lock()
	delete(p.editing, sessionID)
	p.mu.Unlock()
}

// Snapshot prunes expired editing entries and returns deduplicated online and editing slices.
func (p *PresenceTracker) Snapshot() PresenceSnapshot {
	snap := PresenceSnapshot{
		Online:  []OnlineSession{},
		Editing: []EditingState{},
	}
	if p == nil {
		return snap
	}

	now := time.Now().UTC()
	p.mu.Lock()
	defer p.mu.Unlock()

	for k, e := range p.editing {
		if !now.Before(e.ExpiresAt) {
			delete(p.editing, k)
		} else {
			snap.Editing = append(snap.Editing, e)
		}
	}

	bySession := make(map[string]OnlineSession, len(p.online))
	for _, s := range p.online {
		if s.SessionID == "" {
			continue
		}
		if prev, exists := bySession[s.SessionID]; !exists || s.LastActivityAt.After(prev.LastActivityAt) {
			bySession[s.SessionID] = s
		}
	}
	for _, s := range bySession {
		snap.Online = append(snap.Online, s)
	}

	sort.SliceStable(snap.Online, func(i, j int) bool {
		if snap.Online[i].PartyName != snap.Online[j].PartyName {
			return snap.Online[i].PartyName < snap.Online[j].PartyName
		}
		return snap.Online[i].SessionID < snap.Online[j].SessionID
	})
	sort.SliceStable(snap.Editing, func(i, j int) bool {
		return snap.Editing[i].StartedAt.Before(snap.Editing[j].StartedAt)
	})
	return snap
}
