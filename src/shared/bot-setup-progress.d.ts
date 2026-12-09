export type BotSetupFacts = {
    /** The bot record exists (always true wherever this is read). */
    created: boolean;
    /** The agent CLI's availability; null while the check is running. */
    cliInstalled: boolean | null;
    /** The bot's account is signed in. */
    signedIn: boolean;
    /** The first message has been handled (the first run is over). */
    firstReplyDone: boolean;
};
export declare function botSetupFacts(input: {
    cliInstalled: boolean | null;
    signedIn: boolean;
    firstRun: boolean;
}): BotSetupFacts;
/** Completed facts out of the total; an unchecked CLI counts as open. */
export declare function botSetupProgress(facts: BotSetupFacts): {
    done: number;
    total: number;
    complete: boolean;
};
