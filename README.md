# Dion Speaker Helper

Chrome extension and local Native Messaging host for Dion speaker journals. The extension records no audio and performs no voice identification. Each active meeting's room name comes from its own `/event/<room>` URL, including when several meeting tabs are open.

## Recent changes

### Снимок демонстрации (расширение 0.10.0, обработчик 0.9.0)

Закрепите значок Dion на панели Chrome 127 или новее. При активной записи на вкладке с демонстрацией нажмите значок один раз. Зелёная галочка подтверждает сохранение PNG, красный восклицательный знак сообщает об ошибке. Отметка исчезает через две секунды. Вне демонстрации открывается журнал. Правый клик даёт доступ к журналу, настройкам и диагностике. Открытие меню ничего не снимает. Горячих клавиш и фоновой съёмки нет. Dion Secretary 2.7.0 и новее встроит кадры при подготовке протокола.

Обновите локальный обработчик и расширение вместе. При установке передайте `--secretary-config` с путём к настройкам рекордера, где указан существующий каталог `notes`. Перезагрузите расширение до открытия встречи. Для снимков требуется привязка записи к журналу вкладки. Если обработчик не настроен или сайт не даёт доступ к отдельному видеопотоку, снимок недоступен. Журнал продолжает работать.

- [2026-11-11 — Improve Dion speaker journaling](https://github.com/Vaakom/dion-speaker-helper/commit/01977dc2a3c9fe0b1522d7f67ea7eb631a38b27f): use room URLs and screen-share microphone indicators for more reliable journals.
- [2026-10-27 — Improve toolbar status and native host verification](https://github.com/Vaakom/dion-speaker-helper/commit/4cb43743acfcb94e247b71cb023d77e173d3b3da).
- [2026-10-22 — Normalize Windows temporary paths in installer checks](https://github.com/Vaakom/dion-speaker-helper/commit/e100683166d21a98fe9193801ff83dfaed647a94).

[Full commit history](https://github.com/Vaakom/dion-speaker-helper/commits/main/).

## Install

Windows, Chrome and Python 3.12+ are required. Clone this repository into a permanent source folder. Load its `extension` folder through **Load unpacked** at `chrome://extensions`, then copy the ID shown by Chrome.

```text
python -X utf8 -B install.py --extension-id YOUR_EXTENSION_ID --runtime ABSOLUTE_EXTERNAL_RUNTIME
```

The runtime must be outside the source checkout. If omitted, it defaults to `%LOCALAPPDATA%/DionSpeakerHelper/runtime`. It contains the installed native host, configuration and journals; it is never committed to Git. The source extension remains in the checkout, so do not move it without reloading it in Chrome and updating registration.

Use `--python`, `--sessions`, `--active-file` and `--secretary-config` to select an existing recorder environment and settings. The optional secretary config is updated with `journal_root` and the selected extension identity. The legacy `--data-dir` option still chooses a separate journal parent directory. `--dry-run` prints the plan without writing files or changing registration.

For a maintained local installation, copy `config.example.json` to ignored `config.local.json` and set this machine's paths and extension ID. Then `python -X utf8 -B install.py` uses those settings. Unused optional fields can be omitted. The installer registers `local.dion_speaker_helper` for the current Windows user and replaces any existing registration under that name. It does not install Chrome extensions, record audio, download models or change browser permissions.

## Journals and recording lifecycle

Journal entries contain observed speaker indicators, timestamps, room names from the URL and meeting identity hashes. Full meeting URLs and invitation parameters are not retained in plaintext. A room URL alone does not start a journal: a participant tile or the shared screen must also be visible. When the shared screen is visible and no tile signals speech, the extension reads active microphone chips in the upper-right header. The broadcaster label on the shared screen is never a speaker signal. If all meeting indicators disappear, the existing journal stays open with empty speaker observations. Gaps caused by throttling, frozen tabs, sleep or disconnected native messaging cannot be recovered later.

The popup shows selected-tab status and the last saved journal. Stale acknowledgements are not presented as a live connection. Observed names and indicators are not guaranteed ground truth.

Version 0.6 added durable per-tab lifecycle events for tab/window closure and navigation away. Missing participant tiles no longer signal meeting exit because screen sharing and full-screen viewing can hide them. If Dion returns to a waiting screen at the same URL, the extension may continue the journal with empty speaker observations until navigation or tab closure. The extension does not stop audio itself: the recorder consumes lifecycle signals, preserves both audio tracks and records its stop reason. This is separate from transcription.

Configure [Dion Secretary](https://github.com/Vaakom/agent-skills/tree/main/dion-secretary) with `journal_root` matching this host's journals directory. Simultaneous meetings remain separate; ambiguous selection requires an explicit choice.

## Checks

```text
python -X utf8 -B verify.py
```

Node.js must be on PATH, supplied with `--node`, or configured locally. Checks use synthetic fixtures and do not connect to accounts or capture sound. On Windows the verifier looks up the installed Chrome Native Messaging host in the current user's registry and tests its launcher with a harmless unbind message. Use `--source-only` for isolated checks or `--runtime PATH --extension-id ID` to select an explicit runtime. CI checks the standalone product without a local runtime or secretary checkout.

The optional `test_recording_autostop.py` checks recorder integration with mocked audio; it needs the secretary source and NumPy. Set `DION_SECRETARY_SKILL` to that skill directory when it is not in the sibling vault layout. Real Dion exit detection still needs live validation after reloading an updated extension.

See [INSTALL.md](INSTALL.md), [PRIVACY.md](PRIVACY.md), [CHANGELOG.md](CHANGELOG.md) and the MIT [license](LICENSE).

## Toolbar status

Green indicates a fresh speaking observation acknowledged as saved by the native host. Silence, stale acknowledgements, disabled journaling and disconnection return it to grey. This is journal status, not audio recording or verified voice identity. Reload the unpacked extension after updating its code.

Secretary 2.1+ stops healthy audio on bound meeting-window closure or whole-browser closure; other lifecycle signals remain advisory. Missing journals do not block audio capture. Recording and processing remain explicit requests.

Machine-local Dion settings: `%LOCALAPPDATA%/DionSecretary/config.json` and `%LOCALAPPDATA%/DionSpeakerHelper/config.json`. The helper runtime and new journals are under `%LOCALAPPDATA%/DionSpeakerHelper/runtime`. Legacy local config is a fallback only.

## Version evidence (0.8)

Popup shows the executing extension version and host/protocol acknowledged during journal saves. Unknown means no current host acknowledgement; the installed manifest is not proof of execution. Secretary doctor compares configured manifest with fresh journal metadata and reports known reload mismatches. Update installed host through the normal installer and reload the extension to activate changed code; source edits alone do not deploy it.

## План развития определения говорящего

- [ ] На тестовой встрече проверить в Chrome DevTools, передаёт ли Dion через WebSocket или другой канал приложения события начала и окончания речи с идентификатором участника. Проверить, можно ли надёжно сопоставить этот идентификатор с отображаемым именем.
- [ ] Если таких событий нет или они непригодны, проверить статистику WebRTC. Оценить, доступны ли уровни звука отдельных входящих аудиодорожек и сохраняется ли их привязка к участникам. При смешанном потоке без отдельных идентификаторов источников этот способ не подходит для журнала имён.
- [ ] Сравнить найденный сигнал с текущим опросом DOM каждые 500 мс. Провести сценарии с двумя участниками, включая поочерёдную речь, короткие реплики и одновременную речь. Повторить в обычном режиме, при демонстрации экрана и в фоновой вкладке. Сравнить пропуски, неверные имена и задержку определения.
- [ ] Сделать новый сигнал основным, только если он точнее DOM и сохраняет надёжную привязку к участнику во всех трёх режимах. В этом случае оставить DOM резервным источником. Иначе сохранить текущую схему.

Первую проверку провести через DevTools без новых разрешений расширения. В результатах сохранить метрики и обезличенные примеры событий.
