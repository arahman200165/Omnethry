# 0004 Client foundations

**Context.** The PRD gives a visual language and breakpoints but no component library. The owner chose English with right-to-left ready layouts, and a dark-first charcoal theme beside a crisp light one with vivid semantic accents.

**Decision.** Own components on Angular CDK and plain React Native, system fonts. `packages/design` holds tokens, ICU message strings (formatted with `intl-messageformat` on both clients) and original icons. Contrast is tested. Accent colour marks icons and status dots, always beside a text label. Physical left and right styles fail lint.

**Navigation.** Today, Inbox, Library and More on both clients, with Review and System inside More. PRD line 112 and M01 say this; the PRD's catalog section names Today, Inbox, Library and Review as the default shell. The owner asked for both clients to match.

**Alternatives.** Angular Material and React Native Paper would look generic. Transloco and i18next would give two message dialects.

**Consequences.** Plural messages on Android will need an `Intl.PluralRules` polyfill when the first one appears.
