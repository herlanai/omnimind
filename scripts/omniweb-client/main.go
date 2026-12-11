// Build helper for browser and desktop, using the SDK shipped with the pinned Go module.
package main

import (
	"log"
	"os"

	"github.com/herlanai/omnigo/omniweb/client"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: omniweb-client output.ts")
	}
	if err := os.WriteFile(os.Args[1], []byte(client.TypeScript), 0644); err != nil {
		log.Fatal(err)
	}
}
