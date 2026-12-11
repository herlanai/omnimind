//go:build darwin

package main

import (
	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
)

func installFileOpen(queue func(string)) {
	sel := objc.RegisterName
	class := objc.GetClass("OmniGoUIAppShellDelegate")
	if class == 0 {
		return
	}
	read := func(value objc.ID) {
		if value != 0 {
			queue(objc.Send[string](value, sel("UTF8String")))
		}
	}
	class.AddMethod(sel("application:openFile:"), objc.IMP(purego.NewCallback(func(_ objc.ID, _ objc.SEL, _ objc.ID, path objc.ID) bool {
		read(path)
		return true
	})), "B@:@@")
	class.AddMethod(sel("application:openFiles:"), objc.IMP(purego.NewCallback(func(_ objc.ID, _ objc.SEL, app, paths objc.ID) {
		for idx, count := uintptr(0), uintptr(paths.Send(sel("count"))); idx < count; idx++ {
			read(paths.Send(sel("objectAtIndex:"), idx))
		}
		app.Send(sel("replyToOpenOrPrint:"), uint64(0))
	})), "v@:@@")
}
