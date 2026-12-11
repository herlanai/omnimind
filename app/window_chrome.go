package main

const (
	trafficLightTop      = 11
	defaultSidebarOffset = 84
	sidebarButtonWidth   = 28
)

func inWindowDragRegion(x, y, windowWidth, topInset, sidebarOffset float64) bool {
	// Leave the traffic lights, sidebar button and resize edges to AppKit.
	return x >= sidebarOffset+sidebarButtonWidth && x < windowWidth-4 && y >= 4 && y < topInset
}
