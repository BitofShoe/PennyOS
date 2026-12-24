# Undoing her file changes

`lib/penny-file-history.js` keeps how a file was before and after everything Penny does to it, grouped by answer.

- **What is kept.** Every file she writes or edits, and what a terminal command of hers changed, made or deleted in the
  folder it ran in. Copies are in `file-history/` in the data folder, for 30 days, 400 answers or 300 MB.
- **What is not.** Commands in a folder with more than 3,000 files or 48 MB, or more than 200 changes at once; what a
  command does outside its folder; files over 4 MB and files that hold secrets when a command (not she) changed them;
  generated folders such as `node_modules`, `build` and `.git`.
- **Taking back** puts a file back byte for byte. A file that was changed again since is left alone and named. If Penny
  changed it again herself, that later answer has to be undone first. Whatever is taken back can be brought back.
- **Where.** A button under the answer, the list on the Shelf, or by asking her (`undo_my_changes`, only for the same chat).
  When the user presses the button, she is told with their next message.
