# Especificação de Segurança Firestore — DRIVER

## 1. Invariantes de Dados
1. Nenhum usuário não autenticado ou sem e-mail verificado (`email_verified == true`) pode gravar dados no Firestore.
2. Nenhum motorista pode autoaprovar seu próprio cadastro (`status: 'aprovado'`) ou alterar a taxa da central (`settings/central`).
3. Nenhuma corrida concluída (`concluida`) ou cancelada (`cancelada`) pode ter seu valor ou status reaberto por motorista ou passageiro (apenas avaliação mútua restrita aos campos de avaliação ou intervenção administrativa, ou exclusão explícita pelo motorista responsável pelo histórico).
4. Subcoleções `rides/{rideId}/messages` e `rides/{rideId}/recordings` utilizam Master Gate verificando `get(/databases/$(database)/documents/rides/$(rideId))` para garantir que apenas os participantes da corrida ou administradores acessem, e apenas o motorista dono da corrida ou administrador possam excluir gravações/mensagens ao limpar seu histórico.
5. Dados sensíveis de vistoria (CNH, CRLV, selfie ao vivo, telefone, lista de bloqueios) ficam isolados em `drivers/{driverId}/private/{docId}`, acessíveis apenas pelo próprio motorista ou administrador.

## 2. Payloads "Dirty Dozen" (Devem falhar com PERMISSION_DENIED)
1. **Auto-aprovação de motorista**: Motorista cria `drivers/{uid}` com `status: 'aprovado'`.
2. **Escalação de privilégio em `admins`**: Usuário comum tenta gravar em `admins/{uid}`.
3. **Vazamento de PII**: Usuário autenticado tenta ler `drivers/{outroUid}/private/profile`.
4. **Shadow Field em `rides`**: Motorista tenta atualizar `rides/{id}` enviando `{ status: 'em_andamento', isFreeRideHack: true }`.
5. **Reabertura de corrida concluída**: Motorista tenta alterar `finalFare` em uma corrida que já está `concluida`.
6. **Sequestro de corrida já aceita**: Motorista B tenta aceitar `rides/{id}` quando `driverUid` já pertence ao Motorista A.
7. **Spoofing de remetente no chat**: Usuário envia mensagem em `rides/{id}/messages` com `senderUid` diferente do seu `request.auth.uid`.
8. **ID Poisoning**: Gravação de documento com ID contendo 500 caracteres ou caracteres inválidos.
9. **Timestamp falsificado**: Criação de corrida com `createdAt` retroativo distinto de `request.time`.
10. **Alteração de taxa da central por não-admin**: Motorista tenta atualizar `settings/central` com `feePercent: 0`.
11. **Acesso a recibos de terceiros**: Motorista tenta listar `receipts` sem filtrar pelo próprio `ownerUid`.
12. **E-mail não verificado**: Requisição com `email_verified: false` tentando gravar em `clients`.
