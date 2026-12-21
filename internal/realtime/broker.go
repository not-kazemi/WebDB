package realtime

import (
	"sync"
	"time"
)

// Event represents a server-sent event pushed to connected browsers.
type Event struct {
	Type    string         `json:"type"`
	Payload map[string]any `json:"payload,omitempty"`
	Time    time.Time      `json:"time"`
}

// Broker fans out realtime events to all subscribed SSE clients without blocking writers.
type Broker struct {
	mu     sync.Mutex
	nextID uint64
	subs   map[uint64]chan Event
}

// NewBroker constructs a new realtime event broker.
func NewBroker() *Broker {
	return &Broker{
		subs: make(map[uint64]chan Event),
	}
}

// Subscribe registers a new listener with a buffered channel.
func (b *Broker) Subscribe() (uint64, <-chan Event) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.nextID++
	id := b.nextID
	ch := make(chan Event, 16)
	b.subs[id] = ch
	return id, ch
}

// Unsubscribe removes a listener and closes its channel.
func (b *Broker) Unsubscribe(id uint64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if ch, ok := b.subs[id]; ok {
		delete(b.subs, id)
		close(ch)
	}
}

// Publish broadcasts an event to every connected listener. Slow clients drop oldest/overflow events.
func (b *Broker) Publish(eventType string, payload map[string]any) {
	b.PublishExcept(0, eventType, payload)
}

// PublishExcept broadcasts an event to every connected listener except excludeID.
func (b *Broker) PublishExcept(excludeID uint64, eventType string, payload map[string]any) {
	ev := Event{
		Type:    eventType,
		Payload: payload,
		Time:    time.Now().UTC(),
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	for id, ch := range b.subs {
		if excludeID != 0 && id == excludeID {
			continue
		}
		select {
		case ch <- ev:
		default:
		}
	}
}
