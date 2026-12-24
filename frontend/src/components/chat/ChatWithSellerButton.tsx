import { Loader2, MessageSquareText } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { chatApi } from '../../api/chatApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useChat } from '../../context/ChatContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';

interface ChatWithSellerButtonProps {
  /** The store's address (store page), or… */
  store?: string;
  /** …the product (product page): its seller, and the product the question is about. */
  productId?: string;
  className?: string;
}

/**
 * Opens the conversation with the shop (made the first time) and goes there. Visitors sign in first and come
 * back here. Only customer accounts can message shops, so sellers and admins don't see it.
 */
export default function ChatWithSellerButton({ store, productId, className = 'btn btn--ghost' }: ChatWithSellerButtonProps) {
  const { user } = useAuth();
  const { home } = useChat();
  const { notify } = useShop();
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);

  if (user && user.role !== 'customer') return null;

  const open = async () => {
    if (!user) {
      navigate('/login', { state: { from: location } });
      return;
    }
    setBusy(true);
    try {
      const { conversation } = await chatApi.start({ ...(store && { store }), ...(productId && { productId }) });
      navigate(`${home}/${conversation.id}${productId ? `?product=${productId}` : ''}`);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t open the chat', variant: 'error' });
      setBusy(false);
    }
  };

  return (
    <button type="button" className={className} onClick={() => void open()} disabled={busy}>
      {busy ? <Loader2 size={17} className="spin" aria-hidden="true" /> : <MessageSquareText size={17} aria-hidden="true" />} Chat with seller
    </button>
  );
}
