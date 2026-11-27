.PHONY: run test check rat qa-release release db-create db-migrate db-status quest-7-check quest-8-check worker api-contract-setup api-contract-lint api-contract-check
export NAME
run:
	go run ./backend/cmd/server
test:
	go -C backend test -race ./...
	npm test
check:
	go -C backend vet ./...
	npm run check
rat:
	go run ./backend/cmd/rat

db-create:
	go run ./backend/cmd/db create -dir database/migrations "$$NAME"

db-migrate:
	python3 scripts/dev.py migrate

db-status:
	python3 scripts/dev.py status

quest-7-check:
	python3 scripts/quest_7_check.py $(QUEST_ARGS)

CONTRACT_VENV ?= .local/api-contract-venv
CONTRACT_PYTHON ?= $(CONTRACT_VENV)/bin/python

api-contract-setup:
	python3 -m venv "$(CONTRACT_VENV)"
	"$(CONTRACT_PYTHON)" -m pip install -r scripts/requirements-api-contract.txt

api-contract-lint:
	"$(CONTRACT_PYTHON)" scripts/api_contract_check.py --lint-only

api-contract-check:
	"$(CONTRACT_PYTHON)" scripts/api_contract_check.py $(CONTRACT_ARGS)

quest-8-check:
	python3 scripts/quest_8_check.py $(QUEST_ARGS)

worker:
	python3 scripts/dev.py worker $(WORKER_ARGS)

qa-release:
	python3 scripts/qa.py $(QA_ARGS)

release:
	python3 scripts/release.py --output "$(OUTPUT)"
