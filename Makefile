NAME = dynamic-island
UUID := $(shell sed -n 's/.*"uuid"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' metadata.json)
BUILD_DIR = build
ZIP = $(BUILD_DIR)/$(UUID).shell-extension.zip
SCHEMA = schemas/org.gnome.shell.extensions.$(NAME).gschema.xml
GRESOURCE_XML = resources/$(NAME).gresources.xml
GRESOURCE_OUT = $(NAME).gresource
POT = po/$(UUID).pot
PO_FILES = $(wildcard po/*.po)
JS_SOURCES = $(shell find src -type f -name '*.js' | sort)
SRC_EXTRAS = $(filter-out extension.js prefs.js stylesheet.css,$(notdir $(wildcard src/*)))

ifeq ($(UUID),)
$(error Could not read "uuid" from metadata.json)
endif

# Nested session: GNOME 49+ runs inside mutter-devkit, older versions use --nested
SHELL_VERSION := $(shell gnome-shell --version 2>/dev/null | sed 's/[^0-9]*\([0-9]*\).*/\1/')
SHELL_ARGS ?= $(shell [ "$(SHELL_VERSION)" -ge 49 ] 2>/dev/null && echo --devkit || echo --nested --wayland)

.DEFAULT_GOAL := pack
.PHONY: build pack install user-install pot test-shell test-shell-session test-shell-session-mock test-prefs remove clean


build: clean
	mkdir -p $(BUILD_DIR)
	sed -E -z '$(METADATA_FILTER)' metadata.json > $(BUILD_DIR)/metadata.json
	glib-compile-resources --sourcedir=resources --target=$(BUILD_DIR)/$(GRESOURCE_OUT) $(GRESOURCE_XML)
	for catalog in $(PO_FILES); do \
		language=$$(basename "$$catalog" .po); \
		mkdir -p "$(BUILD_DIR)/locale/$$language/LC_MESSAGES" || exit; \
		msgfmt "$$catalog" -o "$(BUILD_DIR)/locale/$$language/LC_MESSAGES/$(UUID).mo" || exit; \
	done


pack: build
	cd src && gnome-extensions pack --force --out-dir=../$(BUILD_DIR) \
		--schema=../$(SCHEMA) \
		--extra-source=../$(BUILD_DIR)/metadata.json \
		--extra-source=../$(BUILD_DIR)/$(GRESOURCE_OUT) \
		--extra-source=../resources/icons \
		--extra-source=../LICENSE \
		$(foreach entry,$(SRC_EXTRAS),--extra-source=./$(entry)) \
		$(if $(PO_FILES),--extra-source=../$(BUILD_DIR)/locale)


# GNOME replaces an installed version that extensions.gnome.org doesn't know with the released one,
# but leaves an extension without a version alone
user-install: METADATA_FILTER = s/,[[:space:]]*"version"[[:space:]]*:[[:space:]]*[0-9]+//; s/"version"[[:space:]]*:[[:space:]]*[0-9]+[[:space:]]*,[[:space:]]*//
user-install: pack
	rm -rf "$${XDG_DATA_HOME:-$$HOME/.local/share}/gnome-shell/extension-updates/$(UUID)"
	gnome-extensions install --force $(ZIP)

install: user-install


pot:
	xgettext --language=JavaScript --from-code=utf-8 --package-name=$(UUID) \
		--keyword=_ --keyword=ngettext:1,2 \
		--output=$(POT) $(JS_SOURCES)
	for catalog in $(PO_FILES); do \
		msgmerge --update --backup=none --no-fuzzy-matching "$$catalog" $(POT) || exit; \
	done


TEST_SHELL_MODE ?= auto
test-shell: pack
	sh scripts/test-shell.sh "$(UUID)" "$(ZIP)" "$(TEST_SHELL_MODE)"


test-shell-session: install
	dbus-run-session -- sh scripts/test-shell-session.sh $(UUID) $(SHELL_ARGS)


# Real MPRIS players don't exist in the nested session, so fake a few on the bus
test-shell-session-mock: install
	dbus-run-session -- sh -c 'python3 scripts/mock-mpris.py Deezer paused & python3 scripts/mock-mpris.py Firefox & sh scripts/test-shell-session.sh "$$@"' _ $(UUID) $(SHELL_ARGS)


test-prefs: user-install
	gnome-extensions prefs $(UUID)


remove:
	rm -rf "$${XDG_DATA_HOME:-$$HOME/.local/share}/gnome-shell/extensions/$(UUID)"


clean:
	rm -rf $(BUILD_DIR) po/*.mo schemas/gschemas.compiled
