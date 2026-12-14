import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInAnonymously, type User } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const hasValidStorageBucket =
  typeof firebaseConfig.storageBucket === 'string' &&
  firebaseConfig.storageBucket.trim().length > 0;

export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

export async function ensurePassengerAuth(): Promise<User> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  const credential = await signInAnonymously(auth);
  return credential.user;
}

export const ADMIN_EMAIL = 'georgeecintia@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function translateFriendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
    return 'Permissão insuficiente no momento. Verifique se você está conectado com sua conta Google e se seu cadastro está aprovado pela central.';
  }
  if (raw.includes('Quota exceeded')) {
    return 'Cota diária gratuita do Firestore atingida. A cota reinicia à meia-noite (Horário do Pacífico).';
  }
  if (raw.includes('the client is offline') || raw.includes('network-request-failed')) {
    return 'Sem conexão com a internet ou servidor indisponível. Seus dados locais continuam protegidos.';
  }
  if (raw.includes('operation-not-allowed') || raw.includes('admin-restricted-operation')) {
    return 'O acesso rápido sem senha precisa estar ativado no Firebase (provedor Anônimo). Como alternativa, você também pode entrar com o Google.';
  }
  if (raw.includes('popup-closed-by-user')) {
    return 'Login cancelado antes de concluir a autenticação com o Google.';
  }
  if (raw.includes('already-accepted')) {
    return 'Esta corrida acabou de ser aceita por outro motorista.';
  }
  if (
    raw.includes('storage/unauthorized') ||
    raw.includes('storage/unauthenticated')
  ) {
    return 'Não foi possível enviar a foto para a nuvem por falta de permissão ou autenticação. A imagem foi protegida localmente neste aparelho.';
  }
  if (
    raw.includes('storage/unknown') ||
    raw.includes('storage/bucket-not-found') ||
    raw.includes('storage/project-not-found') ||
    raw.includes('storage/retry-limit-exceeded') ||
    raw.includes('storage/quota-exceeded') ||
    raw.includes('storage/canceled') ||
    raw.includes('Firebase Storage') ||
    raw.includes('firebasestorage')
  ) {
    return 'O envio da foto para a nuvem falhou por instabilidade de rede ou configuração do servidor. A foto foi comprimida e salva localmente com segurança.';
  }
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed.error) {
      return translateFriendlyError(parsed.error);
    }
  } catch {
    // Não é JSON estruturado
  }
  return raw || 'Ocorreu uma falha inesperada. Tente novamente em instantes.';
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifique sua configuração do Firebase: cliente offline.');
      return false;
    }
    return true;
  }
}

void testConnection();
