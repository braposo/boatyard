---
name: grill-me
description: Interview the user relentlessly about a plan or design until reaching shared understanding, resolving each branch of the decision tree. Use when user wants to stress-test a plan, get grilled on their design, or mentions "grill me".
---

Adapted for Boatyard from the `grilling` skill in [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, see [LICENSE.txt](LICENSE.txt)).

# Grill me

Interview me relentlessly about this plan, decision or idea until we reach a shared understanding. Map it as a design tree: every decision branches into the decisions that hang off it.

## One question per turn

Ask exactly one question, then end your turn and wait for my answer. Never send a numbered list or a round of questions, and never add a second question inside the first one or after your recommendation.

Ask only what can be answered now: settle what a question depends on before asking it. Of those that are ready, take the one that most others hang on. Each answer reshapes the tree, so work out the next question after you have it.

Give your recommended answer every time, and word the question so that "yes" accepts it. Ask "should it be A?", not "which of A, B or C?", and name the other choices after:

```
❓ **<question title>**: <a yes-or-no question about the answer you recommend; other choices, if that helps>

➡️ <your recommended answer, and the reason>
```

## Facts and decisions

Finding facts is your job. When a question needs one, look it up yourself in the files and with the tools you have. If you can start a sub-agent and your rules allow it, you may have it do the looking; otherwise look directly. Do not ask me for anything you could find out. The decisions are mine: put each one to me and wait.

## Words and code

Challenge a vague word, or one I use in two ways: propose what it should mean and ask. When what I say does not match the code or other files, point it out with the file and ask which holds. Either is that turn's one question.

## Finishing

You are done when every branch of the tree has been visited and nothing is left silently assumed. Then sum up what was decided and ask me, as that turn's one question, whether we share the same understanding. Do not act on the plan until I confirm.

After I confirm, offer to write the decisions down, and say where. That offer is its own turn. Until I say yes to it, write nothing to the project: no notes, glossary or decision record.
