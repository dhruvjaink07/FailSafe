package models

import "time"

type APIKey struct {
	ID          string    `json:"id"`
	KeyHash     string    `json:"-"`
	KeyPrefix   string    `json:"key_prefix"`
	Name        string    `json:"name"`
	Environment string    `json:"environment"`
	Role        string    `json:"role"`
	OwnerID     string    `json:"owner_id,omitempty"`
	CreatedAt   time.Time `json:"created_at"`
}
