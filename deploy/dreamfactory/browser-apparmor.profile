# Ubuntu 24.04 restricts unprivileged user namespaces. Permit Chromium's own
# sandbox only for this dedicated service's installed browser executable.
abi <abi/4.0>,
include <tunables/global>
profile dreamfactory-browser /var/lib/dreamfactory-browser/.cache/ms-playwright/chromium-*/chrome-linux*/chrome flags=(unconfined) {
  userns,
}
