import { formatMoney, outcomeOf } from "../../shared/money";
import { outcomeText } from "../theme";

interface Props {
  cents: number;
  /** Show "+" on gains (wins/losses). Without it, plain amounts like buy-ins. */
  signed?: boolean;
  /** Color by outcome. On by default for signed amounts. */
  colored?: boolean;
  className?: string;
}

/** A dollar amount. Wins and losses get a sign as well as a color, so color isn't the only cue. */
export function Money({ cents, signed = false, colored = signed, className = "" }: Props) {
  const color = colored ? outcomeText[outcomeOf(cents)] : "";
  return (
    <span className={`tabular-nums ${color} ${className}`}>{formatMoney(cents, { signed })}</span>
  );
}
