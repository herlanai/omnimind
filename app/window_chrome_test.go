package main

import "testing"

func TestWindowDragStartsOnlyInTitleBar(t *testing.T) {
	for _, test := range []struct {
		name string
		x, y float64
		want bool
	}{
		{"blank title bar", 180, 19, true},
		{"traffic lights", 18, 19, false},
		{"sidebar toggle", 95, 19, false},
		{"editor toolbar", 180, 39, false},
		{"resize edge", 180, 2, false},
		{"right resize edge", 899, 19, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := inWindowDragRegion(test.x, test.y, 900, 38, 84); got != test.want {
				t.Fatalf("drag hit = %v, want %v", got, test.want)
			}
		})
	}
}
