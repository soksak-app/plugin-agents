// The style of the names of the rows of the trees (docs/spec/sessions.md#rows). The tree library draws a name of five characters or more as
// two halves, each in a box of its own, and its style draws the visible copy of each half with `white-space: nowrap`, which drops a space at
// the start and the end of a box: a title whose split falls next to a space, such as "Return PONG", read "ReturnPONG". The visible copy keeps
// its white space without wrapping, and the copy that the library measures for the overflow keeps it too, so both copies hold the same text.
export const ROW_TEXT = `
[data-truncate-content='visible']{white-space: pre;}
[data-truncate-content='overflow']{white-space: pre-wrap;}
`;
