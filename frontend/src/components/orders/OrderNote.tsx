/** What the customer wrote with the order. Shown as plain text, with its line breaks. */
export default function OrderNote({ note }: { note: string | null }) {
  return note ? <blockquote className="order-note">{note}</blockquote> : <p className="order-note order-note--none">No special instructions</p>;
}
