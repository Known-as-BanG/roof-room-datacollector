import { useEffect, useState } from 'react';
import { parseBulkTerms } from './shared/collection-inputs';

interface BulkTermsInputProps {
  label: string;
  terms: readonly string[];
  onChange: (terms: string[]) => void;
  disabled?: boolean;
  noun?: string;
}

const sameTerms = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((term, index) => term === right[index]);

/** Comma- or line-separated entry. Keeps the user's raw text while emitting the parsed terms. */
export function BulkTermsInput({ label, terms, onChange, disabled = false, noun = 'keyword' }: BulkTermsInputProps) {
  const [text, setText] = useState(() => terms.join(', '));
  const termsKey = terms.join('\n');

  // Re-sync only when the saved terms change from outside (another preset, collection-level apply).
  useEffect(() => {
    setText((current) => (sameTerms(parseBulkTerms(current), terms) ? current : terms.join(', ')));
  }, [termsKey]);

  const parsed = parseBulkTerms(text);
  const plural = noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`;
  return (
    <div className="rr-bulk-terms">
      <textarea
        aria-label={label}
        value={text}
        disabled={disabled}
        rows={3}
        placeholder="starliçe, yukka çiçeği, zamia"
        onChange={(event) => {
          setText(event.target.value);
          onChange(parseBulkTerms(event.target.value));
        }}
      />
      <p className="rr-bulk-terms-hint">Separate with commas or new lines.</p>
      {parsed.length > 0 && (
        <ul className="rr-chip-list" aria-label={`Parsed ${plural}`}>
          {parsed.map((term) => <li key={term} className="rr-chip">{term}</li>)}
        </ul>
      )}
      <p className="rr-bulk-terms-count">
        {parsed.length} {parsed.length === 1 ? noun : plural}
      </p>
    </div>
  );
}
