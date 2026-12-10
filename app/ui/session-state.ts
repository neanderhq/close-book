import type { User } from "@firebase/auth";
import type { Actor, Member } from "@/server/auth";

export type Session = { user: Actor; member: Member | null };
export type SessionState = { user: User | null; session: Session | null };

export function changeUser(state: SessionState, user: User | null): SessionState {
  return { user, session: user && user.uid === state.user?.uid ? state.session : null };
}

export function authorizeSession(state: SessionState, session: Session): SessionState {
  return session.user.uid === state.user?.uid ? { ...state, session } : state;
}
