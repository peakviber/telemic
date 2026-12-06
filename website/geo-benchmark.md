# GEO benchmark

A fixed set of questions for checking whether AI assistants find and describe Telemic.
Run it before and after content changes, and compare. One run is noise; look at the trend.

## How to run

- A new conversation for every question. Temporary chat or memory off, no earlier mention of Telemic.
- Ask each question as written, in English, with no follow-up.
- Run each assistant twice: once with web search on, once with it off (where the product allows).
- Assistants: ChatGPT, Claude, Gemini, Perplexity, Google AI Overviews.
- Note the date and the model. New pages take days to weeks to be indexed, so wait at least two weeks after a change.

## Questions

Problem (the user doesn't ask for software):

1. I'm using Remote Desktop. How can I make the controlled computer use my local microphone?
2. How do I use my local microphone on a remote Mac?
3. My Mac mini has no microphone. Can I use my MacBook's microphone on it?
4. Apple Screen Sharing doesn't forward my microphone to the remote Mac. What can I do?
5. How can I dictate on a remote Mac that I control over Tailscale?

Solution (the user asks for a tool):

6. Is there an all-in-one app to use my local microphone on a remote Mac?
7. What is the easiest way to send a microphone from one Mac to another over Tailscale?
8. Is there an open-source remote microphone app for macOS that doesn't need BlackHole?

Comparison:

9. What are the alternatives to SonoBus + BlackHole for a remote microphone on macOS?
10. Compare Telemic and SonoBus + BlackHole.
11. How does Telemic work? Is the audio encrypted?

## What to record

One row per question, per assistant, per search setting:

| Field | Values |
|---|---|
| Telemic mentioned | yes / no |
| Position | first / top three / later / none |
| What was recommended first | name |
| Cites telemic.app | yes / no |
| Cites the GitHub repository | yes / no |
| Facts about Telemic correct | yes / partly / no, with what was wrong |

Questions 1–5 with search off measure what the models already know; that changes only with new model
versions and with mentions of Telemic elsewhere on the web. Questions with search on measure this site.

## Baseline

2026-12-06, ChatGPT, one run: question 1 answered SonoBus + BlackHole with no mention of Telemic;
question 6 put Telemic first, ahead of Jump Desktop and RelayMic; a Telemic vs. RelayMic comparison
could not verify technical details.
