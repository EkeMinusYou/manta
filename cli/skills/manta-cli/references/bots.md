# Bot work

Keep one item per deliverable. Use `manta orchestration item-list` and `manta orchestration item-show --item <n>` first. Use `--all` on the list to include closed items.

- `manta orchestration item-add --title "<title>" --description "<scope>" --done-means "<test>"`. Use `--for <bot-name>` only for a handoff.
- `manta orchestration item-link --item <n> dispatch:<task-id>` links a worker task. A URL or file path can also be a link.
- `manta orchestration item-comment --item <n> --text "<result>"` records progress.
- `manta orchestration item-set --item <n> --status waiting --note "<external dependency>"`. Resume with `--status working`.
- `manta orchestration item-set --item <n> --status needs_you --ask "<one question>" --comment "<context>"`. Do not duplicate an approval or decision gate. The answer arrives in Home.
- `manta orchestration item-done --item <n> --note "<evidence>"` when complete. Respect blockers. For dropped work use `manta orchestration item-cancel --item <n> --reason "<why>"`.
- `manta orchestration item-reassign --item <n> --to <bot-name>` hands work to another bot and wakes it in Home.

For a distinct ongoing job use `manta bot propose --name "<name>" --purpose "<job>"`. Only the owner can create the proposed bot.
