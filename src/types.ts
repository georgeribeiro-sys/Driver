import type { Timestamp } from 'firebase/firestore';

export type ThemeMode = 'light' | 'dark';

export type DriverTab = 'estimar' | 'livre' | 'aovivo' | 'recibos' | 'clientes' | 'backup';
export type AppViewMode = 'driver' | 'adm' | 'client';

export type PaymentMethod = 'pix' | 'dinheiro' | 'debito' | 'credito';

export type RideStatus =
  | 'aguardando'
  | 'aceita'
  | 'a_caminho'
  | 'em_andamento'
  | 'aguardando_pagamento'
  | 'concluida'
  | 'cancelada';

export type RideType = 'padrao' | 'avulsa' | 'agendada' | 'recorrente';

export type DriverStatus = 'pendente' | 'aprovado' | 'bloqueado';

export type NavIconModel = 'seta' | 'hatch' | 'seda' | 'eletrico';

export interface NavIconPreference {
  model: NavIconModel;
  color: string;
}

export interface FarePreset {
  id: string;
  name: string;
  baseFare: number; // Bandeirada (R$)
  perKm: number; // Valor por km (R$)
  perMin: number; // Valor por minuto (R$)
  minFare: number; // Corrida mínima (R$)
}

export interface InstallmentInterest {
  installments: number; // 1 a 12
  ratePercent: number; // Juros % total naquela parcela
}

export interface RideStop {
  id: string;
  address: string;
  lat: number;
  lng: number;
  addedDuringRide?: boolean;
}

export interface PendingStopRequest {
  id: string;
  type: 'add_stop' | 'change_dest';
  address: string;
  lat: number;
  lng: number;
  extraBaseFee: number; // bandeirada + 10% para parada extra
  estimatedDelta: number;
  newEstimatedFare: number;
  newDistanceKm: number;
  newDurationMin: number;
  requestedAtMs: number;
  expiresAtMs: number;
  status: 'pendente' | 'aceita' | 'recusada' | 'expirada';
}

export interface VehicleInspectionReport {
  approved: boolean;
  summary: string;
  plateVisible: boolean;
  exteriorCondition: string;
  interiorCondition: string;
  alerts: string[];
  inspectedAt: string;
  previewPhotos?: string[];
}

export interface DriverProfile {
  uid: string;
  name: string;
  vehicleModel: string;
  vehiclePlate: string;
  vehicleColor: string;
  photoUrl?: string;
  pixKey?: string;
  phone?: string;
  status: DriverStatus;
  online: boolean;
  lat: number;
  lng: number;
  rating: number;
  totalRides: number;
  navIconModel?: NavIconModel;
  navIconColor?: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface DriverPrivateProfile {
  driverId: string;
  phone: string;
  cnhNumber: string;
  cnhEar: boolean;
  cnhExpiryDate?: string; // YYYY-MM-DD
  crlvNumber: string;
  crlvExpiryDate?: string; // YYYY-MM-DD
  cnhDocUrl?: string;
  crlvDocUrl?: string;
  selfieUrl?: string;
  vehicleInspectionReport?: VehicleInspectionReport | null;
  inspectionStatus: DriverStatus;
  notes?: string;
  blockedClients: string[];
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export type MaskedCallTarget = 'counterpart' | 'central';

export interface ActiveRideCall {
  callId: string;
  target: MaskedCallTarget;
  callerRole: 'driver' | 'passenger';
  callerUid: string;
  calleeLabel: string;
  status: 'chamando' | 'conectada' | 'encerrada';
  startedAtMs: number;
  connectedAtMs?: number | null;
  endedAtMs?: number | null;
}

export interface Ride {
  id: string;
  passengerUid: string;
  passengerName: string;
  passengerPhone: string;
  passengerPhotoUrl?: string | null;
  passengerRatingAvg?: number | null;
  passengerRegisteredAt?: string | null;
  driverUid?: string | null;
  driverName?: string | null;
  driverVehicle?: string | null;
  driverPlate?: string | null;
  driverPhone?: string | null;
  driverPixKey?: string | null;
  driverLat?: number | null;
  driverLng?: number | null;
  originAddress: string;
  originLat: number;
  originLng: number;
  destAddress: string;
  destLat: number;
  destLng: number;
  stops?: RideStop[];
  pendingStopRequest?: PendingStopRequest | null;
  activeCall?: ActiveRideCall | null;
  distanceKm: number;
  durationMin: number;
  movingMin?: number;
  stoppedOpenRideMin?: number;
  tollAmount?: number;
  debitFeePercent?: number;
  creditFeePercent?: number;
  estimatedFare: number;
  finalFare?: number | null;
  pendingDebtAmount?: number;
  pendingDebtRideId?: string | null;
  creditorDriverUid?: string | null;
  creditorDriverName?: string | null;
  creditorPixKey?: string | null;
  pendingSettled?: boolean;
  paymentStatus?: 'pago' | 'pendente';
  boardingCode?: string;
  boardingVerifiedBy?: 'code' | 'phone_last4' | 'bypass' | null;
  paymentMethod: PaymentMethod;
  installments: number;
  status: RideStatus;
  rideType: RideType;
  scheduledAt?: string | null;
  recurrence?: string | null;
  recordingActive?: boolean;
  transferLocked?: boolean;
  transferStatus?: DriverTransferStatus | 'completed' | null;
  driverRating?: number | null;
  driverComment?: string | null;
  passengerRating?: number | null;
  passengerComment?: string | null;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface RideMessage {
  id?: string;
  rideId: string;
  senderUid: string;
  senderRole: 'driver' | 'passenger';
  senderName: string;
  text: string;
  createdAt?: Timestamp | unknown;
}

export interface RideRecording {
  id?: string;
  rideId: string;
  driverUid: string;
  chunkIndex: number;
  storagePath: string;
  downloadUrl: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  createdAt?: Timestamp | unknown;
}

export interface ClientRecord {
  id?: string;
  ownerUid: string;
  name: string;
  phone: string;
  photoUrl?: string;
  rating?: number;
  registeredAtStr?: string;
  notes?: string;
  favoriteOrigin?: string;
  favoriteDest?: string;
  totalRides: number;
  totalSpent: number;
  loyaltyPoints: number;
  pendingDebtCount?: number;
  pendingDebtAmount?: number;
  pendingRideId?: string | null;
  creditorDriverUid?: string | null;
  creditorDriverName?: string | null;
  creditorPixKey?: string | null;
  blockedByDebt?: boolean;
  blockedByDriver: boolean;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface ClientProfile {
  id: string; // normalized digits phone
  name: string;
  phone: string;
  photoUrl?: string;
  rating: number;
  totalRides: number;
  registeredAtStr: string;
  pendingDebtCount: number;
  pendingDebtAmount: number;
  pendingRideId?: string | null;
  creditorDriverUid?: string | null;
  creditorDriverName?: string | null;
  creditorPixKey?: string | null;
  blockedByDebt: boolean;
  updatedAt?: Timestamp | unknown;
}

export interface ReceiptRecord {
  id?: string;
  ownerUid: string;
  rideId?: string | null;
  rideCode?: string;
  passengerToken?: string;
  statusLabel?: string;
  dateTimeStr?: string;
  clientName: string;
  clientPhone?: string;
  originAddress: string;
  destAddress: string;
  stopsCount?: number;
  distanceKm: number;
  durationMin?: number;
  stoppedOpenRideMin?: number;
  tollAmount?: number;
  pendingDebtAmount?: number;
  debitFeePercent?: number;
  fare: number;
  paymentMethod: PaymentMethod;
  installments: number;
  platformFeePercent: number;
  platformFeeAmount: number;
  netAmount: number;
  transferLocked?: boolean;
  transferId?: string | null;
  transferStatus?: DriverTransferStatus | 'completed' | null;
  dateStr: string;
  createdAt?: Timestamp | unknown;
}

export interface BackupRecord {
  id: string;
  ownerUid: string;
  label: string;
  exportedAt: string;
  source: 'export' | 'import' | 'sync';
  receiptsCount: number;
  clientsCount: number;
  expensesCount: number;
  presetsCount: number;
  transferLocked?: boolean;
  transferId?: string | null;
  transferStatus?: DriverTransferStatus | 'completed' | null;
  createdAt?: Timestamp | unknown;
}

export interface ExpenseRecord {
  id?: string;
  ownerUid: string;
  category: 'combustivel' | 'manutencao' | 'lavagem' | 'seguro' | 'outros';
  description: string;
  amount: number;
  odometerKm?: number;
  dateStr: string;
  nextMaintenanceKm?: number;
  createdAt?: Timestamp | unknown;
}

export interface SettlementRecord {
  id?: string;
  driverUid: string;
  driverName: string;
  weekLabel: string;
  totalGross: number;
  feePercent: number;
  feeAmount: number;
  pixKey: string;
  status: 'pendente' | 'pago';
  paidAt?: string | null;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export type DriverTransferStatus =
  | 'pendente'
  | 'aguardando_confirmacao'
  | 'concluido'
  | 'em_disputa'
  | 'vencido';

export interface DriverTransferRecord {
  id?: string;
  originalRideId: string;
  originalRideDate: string;
  originalRideOrigin: string;
  originalRideDest: string;
  settlementRideId: string;
  amount: number;
  collectorDriverUid: string;
  collectorDriverName: string;
  collectorDriverPhone: string;
  collectorVehicle: string;
  collectorPlate: string;
  collectorPixKey: string;
  creditorDriverUid: string;
  creditorDriverName: string;
  creditorDriverPhone?: string;
  creditorPixKey: string;
  method?: 'pix' | 'dinheiro';
  proofPhotoUrl?: string | null;
  cashCode4: string;
  enteredCashCode?: string | null;
  status: DriverTransferStatus;
  dueAtMs: number;
  createdAtMs: number;
  collectorMarkedAt?: string | null;
  creditorConfirmedAt?: string | null;
  disputeReason?: string | null;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface CentralTicketMessage {
  id: string;
  senderUid: string;
  senderRole: 'user' | 'adm';
  senderName: string;
  text: string;
  createdAtStr: string;
}

export interface CentralTicket {
  id?: string;
  ownerUid: string;
  userRole: 'driver' | 'passenger';
  userName: string;
  userPhone?: string;
  subject: string;
  status: 'aberto' | 'respondido' | 'encerrado';
  messages: CentralTicketMessage[];
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface CentralSettings {
  centralName: string;
  feePercent: number;
  pixKey: string;
  pixCity: string;
  pixMerchantName: string;
  aiInstructions: string;
  aiFaq: FaqItem[];
  updatedBy?: string;
  updatedAt?: Timestamp | unknown;
}

export interface GeoSuggestion {
  displayName: string;
  lat: number;
  lng: number;
}
