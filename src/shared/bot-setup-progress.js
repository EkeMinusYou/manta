"use strict";
/*
 * A bot's setup completion, as the facts the first screen's checklist
 * is derived from (batch AX, SW-17): the bot exists, its agent CLI is
 * installed, its account is signed in, and its first message has been
 * handled. The first screen maps these facts to its three steps
 * (create / start / first message — install and sign-in fold into
 * "start", Orca's bot-setup-steps shape); the bot settings root maps
 * them to its setup-progress header. One derivation, no parallel
 * tracking: both surfaces read the same facts from the same inputs.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.botSetupFacts = botSetupFacts;
exports.botSetupProgress = botSetupProgress;
function botSetupFacts(input) {
    return {
        created: true,
        cliInstalled: input.cliInstalled,
        signedIn: input.signedIn,
        firstReplyDone: !input.firstRun
    };
}
/** Completed facts out of the total; an unchecked CLI counts as open. */
function botSetupProgress(facts) {
    const total = 4;
    const done = (facts.created ? 1 : 0) +
        (facts.cliInstalled === true ? 1 : 0) +
        (facts.signedIn ? 1 : 0) +
        (facts.firstReplyDone ? 1 : 0);
    return { done, total, complete: done === total };
}
