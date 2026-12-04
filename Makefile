.DEFAULT_GOAL := help

.PHONY: help env setup dataset import-dataset db backend frontend frontend-pwa frontend-dev frontend-https seed stop test build

DATASET_NAME := FoodData_Central_foundation_food_json_2026-10-29
DATASET_URL := https://fdc.nal.usda.gov/fdc-datasets/$(DATASET_NAME).zip
DATASET_DIR := dataset

help:
	@echo "DietNow local development (run from the repository root)"
	@echo "  make setup     Install dependencies, download USDA foods, and import into PostgreSQL"
	@echo "  make dataset   Download and extract the USDA Foundation dataset"
	@echo "  make import-dataset  Migrate PostgreSQL and import the downloaded foods"
	@echo "  make backend   Start PostgreSQL, wait for readiness, and run the API"
	@echo "  make frontend  Prepare HTTPS, build, and serve the installable PWA (port 4173)"
	@echo "  make frontend-dev  Prepare HTTPS and run the frontend with live updates (port 5173)"
	@echo "  make frontend-https  Install frontend dependencies and generate local certificates"
	@echo "  make seed      Start PostgreSQL and load demo data"
	@echo "  make stop      Stop PostgreSQL, preserving its data"
	@echo "  make test      Run backend and frontend tests"
	@echo "  make build     Build backend packages and the frontend"
	@echo "Keep make backend running in another terminal. Phone URLs are printed during HTTPS setup."
	@echo "Trust frontend/.certs/dietnow-local-ca.crt on your phone once (see README)."
	@echo "Press Ctrl+C in each app terminal to stop it."

# Preserve existing configuration, including credentials for an existing DB.
env:
	@test -f backend/.env || cp backend/.env.example backend/.env
	@test -f frontend/.env || cp frontend/.env.example frontend/.env

setup: env
	cd backend && go mod download
	cd frontend && npm ci
	$(MAKE) import-dataset
	@echo "Setup complete. USDA foods are available in PostgreSQL."

# Download atomically; keep the archive and JSON out of git. Existing files are reused.
dataset: $(DATASET_DIR)/$(DATASET_NAME).json

$(DATASET_DIR)/$(DATASET_NAME).zip:
	mkdir -p $(DATASET_DIR)
	curl --fail --location --retry 3 --output $@.tmp $(DATASET_URL)
	unzip -tq $@.tmp
	mv $@.tmp $@

$(DATASET_DIR)/$(DATASET_NAME).json: $(DATASET_DIR)/$(DATASET_NAME).zip
	unzip -p $< $(DATASET_NAME).json > $@.tmp
	test -s $@.tmp
	mv $@.tmp $@

import-dataset: dataset db
	cd backend && go run ./cmd/import-foods -file ../$(DATASET_DIR)/$(DATASET_NAME).json

db: env
	cd backend && docker compose up -d --wait

backend: db
	cd backend && go run ./cmd/api

# Refresh dependencies only when their manifests change or node_modules is missing.
frontend/node_modules/.package-lock.json: frontend/package.json frontend/package-lock.json
	cd frontend && npm ci

frontend-https: env frontend/node_modules/.package-lock.json
	cd frontend && npm run setup:https

frontend: frontend-pwa

frontend-pwa: frontend-https
	cd frontend && npm run build
	cd frontend && npm run preview:https

frontend-dev: frontend-https
	cd frontend && npm run dev:https

# Optional: seed replaces the demo user's profile and today's demo entries.
seed: db
	cd backend && go run ./cmd/seed

stop:
	cd backend && docker compose down

test: db
	cd backend && DIETNOW_REQUIRE_DB=1 go test ./...
	cd frontend && npm test

build:
	cd backend && go build ./...
	cd frontend && npm run build
