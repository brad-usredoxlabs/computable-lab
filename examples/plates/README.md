# Terminal plate viewer

From the repository root, open the synthetic example in an interactive terminal.

```sh
./scripts/cll plate show examples/plates/review.yaml -i
```

Use the arrow keys to inspect a well, **m** to cycle through state, material and volume, and **q** to quit. The selected well shows its event history. Large plates scroll with the selection. Static output breaks wide plates into column groups.

## Inspect a saved graph

```sh
./scripts/cll plate show examples/plates/review.yaml --by material
./scripts/cll plate show examples/plates/review.yaml --by volume --at step-1
./scripts/cll plate inspect @demo C3 --file examples/plates/review.yaml
./scripts/cll plate diff examples/plates/review.yaml --from step-1 --to step-2
./scripts/cll plate inspect examples/plates/review.yaml C3 --format json
```

The viewer reads local JSON or YAML event graphs containing labwares and events. Use a file path or `-` for standard input. Select a plate by name or labware ID using `--name` or `@name --file PATH`. Aliases resolve within that file. No server connection is needed.

An event ID includes that event. A step ID includes everything through the last event in that step. The map uses the browser's computed well states. A dot means unassigned. The diff compares projected occupancy, volume and material labels. A change in history alone leaves a well unchanged. Event projections do not verify physical execution.

Use standard A1 grids up to 32 × 48 with volumes in µL. Text displays up to three significant digits. JSON retains the computed precision and includes all overlays. Piped output omits color. Set `NO_COLOR=1` or use `--no-color` to disable colors in a terminal.

## Inspect a design

```sh
echo 'DESIGN demo USING serial_dilution ON ?plate WITH direction=left_to_right, points=8, targetFormat="96-well";' | ./scripts/cll plate show -
```

Pass a `.cll` file directly and use `--name` when it contains several designs. The browser's draft projection supplies the numbered positions. A question mark indicates unknown contents. If layout inputs are missing, the command reports what remains open.

The built-in synthetic snapshots also work without files.

```sh
./scripts/cll plate diff @prior_plate --fixture --from yesterday_close --to current
```
