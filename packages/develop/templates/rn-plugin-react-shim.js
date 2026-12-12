// Injected by build-rn-plugin: the classic JSX transform emits `React.createElement`, so a file that
// typechecks under `react-jsx` (no `import React`) would reach a free `React` on the phone. `react`
// is a host module (`require('react')`); the host shares no `react/jsx-runtime`.
import React from 'react'

export { React }
