// STAN-UI-10: "bye" closes the Assistant only when it is plainly said to Stan, so nothing else in a conversation can.
const BYE = "(?:bye bye|bye|goodbye|good bye|see (?:you|ya) later)";
const FAREWELL = new RegExp(`^(?:(?:ok|okay|alright|thanks|thank you) )?(?:${BYE} stan(?: ding)?|stan ${BYE})$`);

export function isFarewell(input: string): boolean {
  const text = input.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  return FAREWELL.test(text);
}
