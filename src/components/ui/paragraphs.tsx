import { cn } from '@/lib/cn';
import { splitParagraphs } from '@/lib/format';

interface ParagraphsProps {
  className?: string;
  text: string;
}

/**
 * Plain text as real paragraphs: a blank line starts a new `<p>`, a single line
 * break stays visible. Never parses HTML or Markdown.
 */
export function Paragraphs({ text, className }: ParagraphsProps): null | React.JSX.Element {
  const paragraphs = splitParagraphs(text);

  if (paragraphs.length === 0) return null;

  return (
    // The gap goes above each following paragraph: Firefox 162 adds a bottom margin to a
    // line-clamped box when the cut falls at the end of a paragraph (D90).
    <div className={cn('[&>p+p]:mt-3', className)}>
      {paragraphs.map((paragraph, index) => (
        // Static text: paragraphs can repeat and never reorder, so the index is the stable key.
        // eslint-disable-next-line @eslint-react/no-array-index-key
        <p key={index} className="whitespace-pre-line">
          {paragraph}
        </p>
      ))}
    </div>
  );
}
