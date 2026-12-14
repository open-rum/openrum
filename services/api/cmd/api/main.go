package main

import (
	"os"

	"openrum/internal/apicmd"
)

var version = "development"

func main() {
	apicmd.Main(version, os.Args[1:])
}
