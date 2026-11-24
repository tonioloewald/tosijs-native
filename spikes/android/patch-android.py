#!/usr/bin/env python3
"""What bin/android.ts would do from the app's config, after `tauri android init` and before
every build: edit the GENERATED manifest (idempotently) and copy the backup rules in.

  patch-android.py <gen/android dir> [--backup on|off] [--permission NAME ...]

--backup on   allowBackup=true + fullBackupContent + dataExtractionRules (save file only)
--backup off  allowBackup=false (and no rules)
--keep-intent  rewrites MainActivity.kt so onNewIntent calls setIntent
--permission  adds <uses-permission android:name="android.permission.NAME"/>
"""
import re, shutil, sys
from pathlib import Path

gen = Path(sys.argv[1])
args = sys.argv[2:]
backup = args[args.index('--backup') + 1] if '--backup' in args else None
permissions = [args[i + 1] for i, a in enumerate(args) if a == '--permission']

manifest = gen / 'app/src/main/AndroidManifest.xml'
text = manifest.read_text()

# permissions: drop the ones a previous run added, then add this run's
text = re.sub(r'\n    <uses-permission android:name="android\.permission\.[A-Z_]+" /> <!-- tosijs -->', '', text)
added = ''.join(f'\n    <uses-permission android:name="android.permission.{p}" /> <!-- tosijs -->' for p in permissions)
text = text.replace('<uses-permission android:name="android.permission.INTERNET" />',
                    '<uses-permission android:name="android.permission.INTERNET" />' + added, 1)

# backup attributes on <application>
text = re.sub(r'\n        android:(allowBackup|fullBackupContent|dataExtractionRules)="[^"]*"', '', text)
attrs = {
    'on': '\n        android:allowBackup="true"\n        android:fullBackupContent="@xml/tosijs_backup"\n        android:dataExtractionRules="@xml/tosijs_extraction"',
    'off': '\n        android:allowBackup="false"',
    None: '',
}[backup]
text = text.replace('<application', '<application' + attrs, 1)
manifest.write_text(text)

# MainActivity is generated too: keep the newest intent as activity.intent, so a plugin that
# loads after onNewIntent (always the case when the process was dead) can still read it.
if '--keep-intent' in args:
    for main in gen.glob('app/src/main/java/**/MainActivity.kt'):
        package = main.read_text().split('\n')[0]
        main.write_text(package + '''

import android.content.Intent
import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  // tosijs: see patch-android.py
  override fun onNewIntent(intent: Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }
}
''')

xml = gen / 'app/src/main/res/xml'
for name in ('tosijs_backup.xml', 'tosijs_extraction.xml'):
    if backup == 'on':
        shutil.copy(Path(__file__).parent / 'android-overlay/res/xml' / name, xml / name)
    else:
        (xml / name).unlink(missing_ok=True)
print(f'patched {manifest}: backup={backup} permissions={permissions}')
