# Saves and updates

## Where your career is saved

The game saves itself after every move into the browser's local storage, under the key
`voidtrader.v1`. Each browser (and the Android app) keeps its own save. Clearing site data for
the page, or uninstalling the app, deletes it.

## Backing up and moving a career

Menu › Settings › **Export save** writes the career to a JSON file. **Import save** loads one
back, replacing the current career. Use these to move between the web version, the single-file
version and the Android app, or to keep a backup.

In the Android app, Export opens the share sheet: save the file to Drive, Files or wherever suits
you. Import opens the system file picker.

## Updates

**Web version:** always the newest release. Nothing to do.

**Android app:** Menu › Settings › **Updates** shows your version. The game checks GitHub for a
newer release when it starts (no more than twice a day). When one is out you'll get a short
notice, and Settings shows what changed with three choices:

- **Download and install** downloads the APK with Android's download manager, then opens the
  installer. The first time, Android asks you to allow installing apps from Void Trader. Your save
  is kept.
- **Skip this version** stops the notice for that release.
- **Check on start** turns the automatic check off or on. **Check now** checks right away.

**Single HTML file:** the same Updates box links to the new release on GitHub.

The updater only talks to `api.github.com` and the release download, and only when it checks.

## Moving from 1.11.4

The 1.11.4 APK was signed with a key that was lost, so 1.12.0 can't install over it. Export your
save in 1.11.4, uninstall it, install 1.12.0 and import the save. Every later version installs over
1.12.0 normally.
