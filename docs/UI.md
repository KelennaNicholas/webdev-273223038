# UI checklist

<!-- Exercise 4 hands this in. Tick an item only when you have checked it, and replace
     the "how I checked" line with what you actually did. An unticked box is not a
     failure: it is a gap you then write into READINESS.md. A ticked box you cannot
     demonstrate at the defence is worse than an unticked one. -->

"Modern" is not a style. It is a short list of things a user notices when they are
missing: the screen tells you what is happening, you can get through it with a keyboard,
the text is readable, and nothing jumps around while it loads.

## Layout and typography

- [x] **One spacing scale and one type scale.** Sizes come from a small set of design tokens, not from numbers typed where they were needed.
  - how I checked: Inspected the CSS in `src/public/index.html`; layout spacing uses the `--space-*` tokens and text sizes use the `--text-*` tokens.
- [x] **Responsive at 380, 768 and 1280 pixels wide.** No horizontal scrollbar, no text running under another element.
  - how I checked: Opened the signed-in screen in local Chromium at 380, 768 and 1280 px; checked for horizontal overflow and visually inspected full-page screenshots at each width.
- [x] **Nothing jumps while the page loads.** Images and cards reserve their space before their content arrives.
  - how I checked: Playwright `PerformanceObserver` measurement during a delayed group-list load reported CLS 0.000 at 380, 768 and 1280 px.

## The four states, on every screen

A screen that only handles "it worked" is a screen that lies to the user on the day it matters.

- [x] **Loading.** Something tells the user the app is working, within about 100 ms.
  - how I checked: Playwright found “Loading study groups…” within 100 ms while the mocked group request was delayed 650 ms; see [loading screenshot](./evidence/groups-loading.png).
- [x] **Empty.** The screen says what this list is for and what to do next, instead of showing nothing.
  - how I checked: Mocked an empty group-list response and verified the next-step message; see [empty screenshot](./evidence/groups-empty.png).
- [x] **Error.** A sentence a person can read. Never a raw JSON body, never a stack trace, never just "Error".
  - how I checked: Mocked a failed group-list request and verified the friendly retry message; see [error screenshot](./evidence/groups-error.png).
- [x] **Success.** The user can see that what they did took effect, without reloading the page to find out.
  - how I checked: In the keyboard flow, joined a group and verified its button changed to “Joined” and the group appeared in “My Study Groups”; see [loaded groups screenshot](./evidence/groups-success.png).

## Keyboard and accessibility

- [x] **The main flow works with the keyboard alone.** Sign in, do the core action, sign out, without touching the mouse.
  - how I checked: Playwright keyboard-only flow filled and submitted sign-in, joined a group, and signed out; it also checked the Google sign-in link.
- [x] **The focused element is visible.** A `:focus-visible` outline that is not switched off.
  - how I checked: In Chromium, tabbed to a control and checked that it matched `:focus-visible` and had a visible outline.
- [x] **Text contrast is at least 4.5:1.** Name the tool you measured with.
  - how I checked: A Playwright computed-style contrast audit measured visible text against its rendered background in light and dark themes at 380, 768 and 1280 px; all measured pairs were at least 4.5:1.
- [x] **Every input has a label** a screen reader reads, not just placeholder text.
  - how I checked: Playwright checked the visible login, create-group, recommendation and joined-group activity inputs and textareas; each had an associated label.
- [x] **The page has a correct `<title>` and `lang`.**
  - how I checked: Chromium DOM assertions confirmed `<title>Study Groups - Research Club</title>` and `lang="en"`.
- [x] **Touch targets are at least 44 pixels.**
  - how I checked: Playwright measured visible buttons, links, inputs and textareas at 380, 768 and 1280 px; all were at least 44 px high.

## The model feature

- [x] **It shows that it is thinking.** A model call is slow and a free service may have been asleep; a frozen button is the worst possible answer.
  - how I checked: Delayed a mocked recommendation response and verified the “Finding study group suggestions…” status; see [model thinking screenshot](./evidence/model-thinking.png).
- [x] **It shows when it failed,** and the rest of the screen still works.
  - how I checked: Returned the fallback source from the mocked recommendation endpoint; verified the fallback notice and that a matching group suggestion still rendered. See [model fallback screenshot](./evidence/model-fallback.png).
- [x] **The user can tell the model's suggestion from a fact.** It is labelled as a suggestion, not presented as data the app knows.
  - how I checked: Verified the result heading says “Suggestion: Math Circle” and the UI labels the result as AI-assisted; see [model fallback screenshot](./evidence/model-fallback.png).

## Decisions

- [x] **Dark mode, or a written decision not to have one.**
  - what I decided and why: Added a user-controlled light/dark toggle so users can choose their preferred display. Checked both themes for readable contrast and verified the toggle in Chromium.

## Evidence

<!-- Screenshots of at least the four states of one screen, and of the model feature
     thinking and failing. A link to them is enough; they do not have to be in the repo. -->

The screenshots above were captured locally in Chromium with mocked API responses. The Google sign-in link and recommendation states were exercised without contacting Google or a live model provider. `npm test` passed all 58 tests.
