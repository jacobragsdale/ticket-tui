Synthetic responses for fixture mode, one JSON file per exchange in the format @basis/ui/fixture-record.schema.json
describes. vp dev answers from them, and so do the route tests. They are recorded from `ticket-tui serve` over the
synthetic team database by `python3 scripts/serve_fixtures.py` from the repository's root: run it again whenever the
server's answers change. Fixture mode does not match a POST body, so query.json answers every query.
