package ipdb

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
)

// magic opens every encoded table. A format change must change it, so a binary
// never misreads a table written for another layout.
const magic = "OPENRUM-IPDB-1\n"

// unknownIndex is the country index every table reserves for addresses that
// are not allocated to a country, including private and reserved space.
const unknownIndex = 0

// Encode writes a gzip-compressed table. Starts are delta-encoded as varints
// because adjacent ranges sit close together, which is what lets the vendored
// file stay a few megabytes rather than the tens of megabytes the CSV takes.
func Encode(writer io.Writer, table *Table) error {
	compressed, err := gzip.NewWriterLevel(writer, gzip.BestCompression)
	if err != nil {
		return err
	}
	buffered := bufio.NewWriter(compressed)
	scratch := make([]byte, binary.MaxVarintLen64)
	putUvarint := func(value uint64) {
		size := binary.PutUvarint(scratch, value)
		_, _ = buffered.Write(scratch[:size])
	}
	_, _ = buffered.WriteString(magic)
	putUvarint(uint64(len(table.Source)))
	_, _ = buffered.WriteString(table.Source)
	putUvarint(uint64(len(table.countries)))
	for _, code := range table.countries {
		_, _ = buffered.WriteString(code)
	}

	putUvarint(uint64(len(table.v4Starts)))
	previous := uint32(0)
	for _, start := range table.v4Starts {
		putUvarint(uint64(start - previous))
		previous = start
	}
	_, _ = buffered.Write(table.v4Codes)

	putUvarint(uint64(len(table.v6High)))
	previousHigh, previousLow := uint64(0), uint64(0)
	for index := range table.v6High {
		high, low := table.v6High[index], table.v6Low[index]
		putUvarint(high - previousHigh)
		if high == previousHigh {
			putUvarint(low - previousLow)
		} else {
			putUvarint(low)
		}
		previousHigh, previousLow = high, low
	}
	_, _ = buffered.Write(table.v6Codes)

	if err := buffered.Flush(); err != nil {
		return err
	}
	return compressed.Close()
}

// Decode reads a table written by Encode and checks that it can be searched:
// both families must start at the bottom of their address space and ascend.
func Decode(data []byte) (*Table, error) {
	compressed, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("ip database: %w", err)
	}
	defer func() { _ = compressed.Close() }()
	reader := bufio.NewReaderSize(compressed, 64<<10)

	header := make([]byte, len(magic))
	if _, err := io.ReadFull(reader, header); err != nil || string(header) != magic {
		return nil, errors.New("ip database: unrecognised format")
	}
	readCount := func(limit uint64) (int, error) {
		value, err := binary.ReadUvarint(reader)
		if err != nil {
			return 0, err
		}
		if value > limit {
			return 0, fmt.Errorf("count %d exceeds %d", value, limit)
		}
		return int(value), nil
	}
	table := &Table{}

	sourceLength, err := readCount(1 << 10)
	if err != nil {
		return nil, fmt.Errorf("ip database source: %w", err)
	}
	source := make([]byte, sourceLength)
	if _, err := io.ReadFull(reader, source); err != nil {
		return nil, fmt.Errorf("ip database source: %w", err)
	}
	table.Source = string(source)

	countryCount, err := readCount(math.MaxUint8 + 1)
	if err != nil {
		return nil, fmt.Errorf("ip database countries: %w", err)
	}
	if countryCount == 0 {
		return nil, errors.New("ip database: no countries")
	}
	codes := make([]byte, countryCount*2)
	if _, err := io.ReadFull(reader, codes); err != nil {
		return nil, fmt.Errorf("ip database countries: %w", err)
	}
	table.countries = make([]string, countryCount)
	for index := range table.countries {
		table.countries[index] = string(codes[index*2 : index*2+2])
	}
	if table.countries[unknownIndex] != Unknown {
		return nil, errors.New("ip database: first country must be ZZ")
	}

	v4Count, err := readCount(1 << 24)
	if err != nil {
		return nil, fmt.Errorf("ip database ipv4 ranges: %w", err)
	}
	if v4Count == 0 {
		return nil, errors.New("ip database: no ipv4 ranges")
	}
	table.v4Starts = make([]uint32, v4Count)
	current := uint64(0)
	for index := range table.v4Starts {
		delta, err := binary.ReadUvarint(reader)
		if err != nil {
			return nil, fmt.Errorf("ip database ipv4 ranges: %w", err)
		}
		if index > 0 && delta == 0 {
			return nil, errors.New("ip database: ipv4 ranges are not ascending")
		}
		current += delta
		if current > math.MaxUint32 {
			return nil, errors.New("ip database: ipv4 range out of bounds")
		}
		table.v4Starts[index] = uint32(current)
	}
	if table.v4Starts[0] != 0 {
		return nil, errors.New("ip database: ipv4 ranges must start at 0.0.0.0")
	}
	table.v4Codes = make([]uint8, v4Count)
	if _, err := io.ReadFull(reader, table.v4Codes); err != nil {
		return nil, fmt.Errorf("ip database ipv4 countries: %w", err)
	}

	v6Count, err := readCount(1 << 24)
	if err != nil {
		return nil, fmt.Errorf("ip database ipv6 ranges: %w", err)
	}
	if v6Count == 0 {
		return nil, errors.New("ip database: no ipv6 ranges")
	}
	table.v6High = make([]uint64, v6Count)
	table.v6Low = make([]uint64, v6Count)
	high, low := uint64(0), uint64(0)
	for index := range table.v6High {
		highDelta, err := binary.ReadUvarint(reader)
		if err != nil {
			return nil, fmt.Errorf("ip database ipv6 ranges: %w", err)
		}
		lowValue, err := binary.ReadUvarint(reader)
		if err != nil {
			return nil, fmt.Errorf("ip database ipv6 ranges: %w", err)
		}
		if highDelta == 0 {
			if index > 0 && lowValue == 0 {
				return nil, errors.New("ip database: ipv6 ranges are not ascending")
			}
			if low+lowValue < low {
				return nil, errors.New("ip database: ipv6 range out of bounds")
			}
			low += lowValue
		} else {
			if high+highDelta < high {
				return nil, errors.New("ip database: ipv6 range out of bounds")
			}
			high += highDelta
			low = lowValue
		}
		table.v6High[index], table.v6Low[index] = high, low
	}
	if table.v6High[0] != 0 || table.v6Low[0] != 0 {
		return nil, errors.New("ip database: ipv6 ranges must start at the unspecified address")
	}
	table.v6Codes = make([]uint8, v6Count)
	if _, err := io.ReadFull(reader, table.v6Codes); err != nil {
		return nil, fmt.Errorf("ip database ipv6 countries: %w", err)
	}
	for _, code := range table.v4Codes {
		if int(code) >= countryCount {
			return nil, errors.New("ip database: ipv4 country index out of range")
		}
	}
	for _, code := range table.v6Codes {
		if int(code) >= countryCount {
			return nil, errors.New("ip database: ipv6 country index out of range")
		}
	}
	return table, nil
}
