package main

import (
	_ "embed"
	"flag"
	"fmt"
	"io"
)

// Both examples ship inside the binary so demos work outside a checkout.
//
//go:embed examples/first-review.json
var demoPlan []byte

//go:embed examples/graph-microservices.json
var demoGraph []byte

func runDemo(args []string, out, diagnostic io.Writer, show func(*AVCInput, []byte) int) int {
	fs := flag.NewFlagSet("demo", flag.ContinueOnError)
	fs.SetOutput(diagnostic)
	printOnly := fs.Bool("print", false, "Print the input JSON without opening a window")
	fs.Usage = func() {
		fmt.Fprintln(diagnostic, "Usage: avc demo [--print] [plan|graph]")
		fmt.Fprintln(diagnostic, "Review a built-in example. Confirm prints JSON. Cancel exits 130.")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		if err == flag.ErrHelp {
			return 0
		}
		return 2
	}
	if fs.NArg() > 1 || (fs.NArg() == 1 && fs.Arg(0) != "plan" && fs.Arg(0) != "graph") {
		fs.Usage()
		return 2
	}
	raw := demoPlan
	if fs.Arg(0) == "graph" {
		raw = demoGraph
	}
	if *printOnly {
		if _, err := out.Write(raw); err != nil {
			fmt.Fprintf(diagnostic, "avc demo: %v\n", err)
			return 1
		}
		return 0
	}
	// A demo always asks for review, even with a short example.
	decision, err := decide(raw, 0, true)
	if err != nil {
		fmt.Fprintf(diagnostic, "avc demo: %v\n", err)
		return 1
	}
	return show(decision.Input, raw)
}
