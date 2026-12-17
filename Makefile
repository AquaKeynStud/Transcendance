# =============================== VARIABLES =============================== #

NAME        := ft_transcendance

COMPOSE     := docker compose
COMPOSE_DEV := $(COMPOSE) -f docker-compose.yml -f docker-compose.dev.yml

RESET       := \033[0m
RED         := \033[1;31m
BLUE        := \033[1;36m
GREEN       := \033[1;32m
YELLOW      := \033[1;33m

MAKEFLAGS   += --no-print-directory

# =============================== COMMANDES =============================== #

all: up

init-env:
	@if [ ! -f .env ]; then \
		cp .env.example .env; \
		sed -i "s/^POSTGRES_PASSWORD=$$/POSTGRES_PASSWORD=$$(openssl rand -hex 24)/" .env; \
		sed -i "s/^DJANGO_SECRET_KEY=$$/DJANGO_SECRET_KEY=$$(openssl rand -hex 48)/" .env; \
		printf "$(YELLOW)⚠️  Fichier .env créé depuis .env.example$(RESET)\n"; \
	fi

build: init-env
	@printf "$(BLUE)🎐 • Building $(NAME)...$(RESET)\n"
	@$(COMPOSE) build
	@printf "$(BLUE)-> Build completed! ⛲️$(RESET)\n"

up: init-env
	@printf "$(GREEN)🎍 • Starting $(NAME)...$(RESET)\n"
	@$(COMPOSE) up -d --build
	@printf "$(GREEN)-> Application is up and running! 🐉$(RESET)\n"

dev: init-env
	@$(COMPOSE) down
	@$(COMPOSE_DEV) up -d --build backend frontend
	@$(COMPOSE_DEV) exec backend python manage.py migrate --noinput
	@$(COMPOSE_DEV) exec backend python manage.py seed
	@printf "$(GREEN)-> Mode dev : http://localhost:3000 (API : http://localhost:8000)$(RESET)\n"

test:
	@$(COMPOSE_DEV) exec backend python -m pytest

down:
	@printf "$(YELLOW)🚧 • Stopping $(NAME)...$(RESET)\n"
	@$(COMPOSE) down

logs:
	@$(COMPOSE) logs -f

status:
	@$(COMPOSE) ps

re: down up

migrate:
	@$(COMPOSE) exec backend python manage.py migrate

shell-back:
	@$(COMPOSE) exec backend /bin/sh

shell-db:
	@$(COMPOSE) exec database sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

clean:
	@printf "$(YELLOW)🔥 • Cleaning containers and local volumes...$(RESET)\n"
	@$(COMPOSE) down -v --rmi local

fclean:
	@printf "⚠️  Êtes-vous sûr de vouloir tout supprimer (conteneurs, volumes, images) ? [y/N] "; \
	read choice; \
	if [ "$$choice" = "y" ] || [ "$$choice" = "Y" ]; then \
		$(COMPOSE) down -v --rmi local --remove-orphans; \
		printf "$(RED)-> Full cleanup completed 🧨$(RESET)\n"; \
	else \
		printf "$(RED)-> Operation aborted 🐦‍🔥$(RESET)\n"; \
	fi

env:
	@if [ -f .env ]; then \
		sed 's/=.*/=/' .env > .env.example; \
		echo "✅ Fichier .env.example généré/mis à jour avec succès !"; \
	else \
		echo "❌ Erreur : Aucun fichier .env trouvé à la racine."; \
		exit 1; \
	fi

.PHONY: all init-env build up dev test down logs status re migrate shell-back shell-db clean fclean env