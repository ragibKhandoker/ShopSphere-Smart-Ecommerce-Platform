// Shapes of the My Account data returned by /api/users (see backend userController.ts).

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** Photo URL: an uploaded photo (/api/users/:id/photo?v=…), a Google photo, or '' for none. */
  avatar: string;
  role: 'customer' | 'admin';
  createdAt: string;
}

export interface ProfileInput {
  name: string;
  email: string;
  phone: string;
}

export type AddressType = 'home' | 'office' | 'other';

export interface AddressInput {
  fullName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  type: AddressType;
  isDefault: boolean;
}

export interface Address extends AddressInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface PasswordInput {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/** Field name -> message, as sent by the backend validators. */
export type FieldErrors = Partial<Record<string, string>>;

/** What useAuth() returns (context/AuthContext.jsx). */
export interface AuthContextValue {
  user: User | null;
  isAuthenticated: boolean;
  initializing: boolean;
  login: (data: { email: string; password: string; remember?: boolean }) => Promise<User>;
  register: (data: { name: string; email: string; password: string; phone?: string }) => Promise<User>;
  loginWithGoogle: (credential: string) => Promise<{ user: User; isNewUser: boolean }>;
  logout: () => Promise<void>;
  /** Replace the signed-in user's details, e.g. after editing the profile. */
  updateUser: (user: User) => void;
}
