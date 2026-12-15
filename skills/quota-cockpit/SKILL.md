---
name: quota-cockpit
description: >-
  Open the interactive Quota Cockpit side-panel dashboard or render an inline
  real-time model quota card showing 5-hour and weekly remaining percentages,
  live reset countdown timers, burn-rate pace indicators, usage trend
  sparklines, and local brain/scratch storage metrics. Activate whenever the
  user asks to check model quota, remaining usage, reset countdowns, or open
  the quota dashboard.
---

# Quota Cockpit Skill

Use the `quota-cockpit_cockpit` MCP server tools to display live model quota and local session storage metrics:

1. **Side-panel / Full-page Dashboard (`open_quota_dashboard`)**:
   - Call `open_quota_dashboard` when the user wants to open or update the full interactive Quota Cockpit in the right-hand side pane (with circular gauges, live countdowns, burn-rate pace analysis, SVG trend sparklines, and local session storage breakdown).
2. **Inline Quota Summary Card (`show_inline_quota_card`)**:
   - Call `show_inline_quota_card` when the user asks for a quick inline quota check right inside the conversation stream.
3. **Model Strategy Advice**:
   - After calling either tool, read the returned plain-text summary (`content`) if the user also asked for advice on which model group (Gemini vs. Claude/GPT) or effort level to use before the next 5-hour or weekly reset.
