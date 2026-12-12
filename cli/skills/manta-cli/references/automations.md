# Scheduled work

Check `manta orchestration automation-list` for existing runs. Use `manta orchestration automation-add --name "<name>" --prompt "<self-contained task>" --daily 09:00`. A file can supply the prompt via `--prompt-file <path>`.

Choose one trigger. Use `--in <minutes>` or `--once-at <ISO-datetime>` for a single reminder. For repetition use `--every <minutes>`, `--daily HH:MM`, `--weekdays HH:MM`, `--weekly <0-6> --time HH:MM` (Sunday is 0), or `--expr "<cron or RRULE>"`. Use `--timezone <IANA-zone>` when specified. Add `--disabled` to start paused.

- `manta orchestration automation-edit --id <id> --disable` pauses a schedule. Use `--enable` to resume it. A trigger replaces the current trigger.
- `manta orchestration automation-run --id <id>` requests an immediate run.
- `manta orchestration automation-delete --id <id>` removes the schedule.

Report the time and result destination from the receipt. Each run has its own thread. Results normally post to Home without waking the bot. The app can turn off posting. Do not poll.
