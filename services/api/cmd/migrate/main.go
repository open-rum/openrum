package main

import (
	"os"

	"openrum/internal/migratecmd"
)

func main() {
	migratecmd.Main(os.Args[1:])
}
