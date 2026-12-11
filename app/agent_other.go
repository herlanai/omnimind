//go:build !unix

package main

import "os/exec"

func configureAgentProcess(*exec.Cmd) {}
