//go:build darwin

package main

import (
	"errors"
	"math"

	"github.com/ebitengine/purego/objc"
)

type windowPoint struct{ X, Y float64 }
type windowSize struct{ Width, Height float64 }
type windowRect struct {
	Origin windowPoint
	Size   windowSize
}

func installWindowChrome() (int, func()) {
	window := webWindow()
	if window == 0 {
		return defaultSidebarOffset, func() {}
	}
	sel := objc.RegisterName
	zoom := window.Send(sel("standardWindowButton:"), uint64(2))
	if zoom == 0 {
		return defaultSidebarOffset, func() {}
	}
	bounds := objc.Send[windowRect](zoom, sel("bounds"))
	button := objc.Send[windowRect](zoom, sel("convertRect:toView:"), bounds, objc.ID(0))
	sidebarOffset := math.Ceil(button.Origin.X + button.Size.Width + 8)
	topInset := button.Size.Height + 2*trafficLightTop

	eventClass := objc.ID(objc.GetClass("NSEvent"))
	eventWindow := sel("window")
	styleMask := sel("styleMask")
	location := sel("locationInWindow")
	frameSelector := sel("frame")
	eventType := sel("type")
	toScreen := sel("convertPointToScreen:")
	setOrigin := sel("setFrameOrigin:")
	const (
		leftDown    = 1
		leftUp      = 2
		leftDragged = 6
	)
	var dragging bool
	var start, origin windowPoint
	monitorBlock := objc.NewBlock(func(_ objc.Block, event objc.ID) objc.ID {
		switch event.Send(eventType) {
		case leftDown:
			dragging = false
			if event.Send(eventWindow) != window || window.Send(styleMask)&(1<<14) != 0 {
				return event
			}
			point := objc.Send[windowPoint](event, location)
			frame := objc.Send[windowRect](window, frameSelector)
			if !inWindowDragRegion(point.X, frame.Size.Height-point.Y, frame.Size.Width, topInset, sidebarOffset) {
				return event
			}
			origin = frame.Origin
			start = objc.Send[windowPoint](window, toScreen, point)
			dragging = true
			return 0
		case leftDragged:
			if dragging && event.Send(eventWindow) == window {
				point := objc.Send[windowPoint](event, location)
				cursor := objc.Send[windowPoint](window, toScreen, point)
				window.Send(setOrigin, windowPoint{X: origin.X + cursor.X - start.X, Y: origin.Y + cursor.Y - start.Y})
				return 0
			}
		case leftUp:
			if dragging {
				dragging = false
				return 0
			}
		}
		return event
	})
	const dragEvents = uint64(1<<leftDown | 1<<leftDragged | 1<<leftUp)
	monitor := eventClass.Send(sel("addLocalMonitorForEventsMatchingMask:handler:"), dragEvents, monitorBlock)
	return int(sidebarOffset), func() {
		if monitor != 0 {
			eventClass.Send(sel("removeMonitor:"), monitor)
		}
		monitorBlock.Release()
	}
}

func webWindow() objc.ID {
	sel := objc.RegisterName
	app := objc.ID(objc.GetClass("NSApplication")).Send(sel("sharedApplication"))
	windows := app.Send(sel("windows"))
	webView := objc.GetClass("WKWebView")
	// The WebView window already exists when OmniGo signals ready. AppKit can
	// still be activating it, so the key-window property can be empty here.
	for i, count := uintptr(0), uintptr(windows.Send(sel("count"))); i < count; i++ {
		window := windows.Send(sel("objectAtIndex:"), i)
		if window.Send(sel("contentView")).Send(sel("isKindOfClass:"), webView) != 0 {
			return window
		}
	}
	return 0
}

func setPresentationFullscreen(enabled bool) (bool, error) {
	window := webWindow()
	if window == 0 {
		return false, errors.New("找不到演示窗口")
	}
	sel := objc.RegisterName
	const fullScreenMask = uint64(1 << 14)
	fullscreen := uint64(window.Send(sel("styleMask")))&fullScreenMask != 0
	if fullscreen == enabled {
		return false, nil
	}
	window.Send(sel("toggleFullScreen:"), objc.ID(0))
	return true, nil
}
