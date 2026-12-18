// The home page's introduction, under its heading. Admins edit it in the portal (Home page),
// which shows it with this same component as a preview. A blank line starts a new
// paragraph; a single line break stays a line break.
import { paragraphs } from "../../shared/schema";

export function HomeIntro({ text }: { text: string }) {
  const seen = new Map<string, number>();
  return paragraphs(text).map((paragraph) => {
    // Keyed by its text (repeats numbered), so editing one paragraph keeps the others.
    const n = (seen.get(paragraph) ?? 0) + 1;
    seen.set(paragraph, n);
    return (
      <p key={`${n}:${paragraph}`} className="mt-2 max-w-2xl whitespace-pre-line">
        {paragraph}
      </p>
    );
  });
}
