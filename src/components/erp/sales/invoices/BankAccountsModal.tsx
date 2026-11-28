import React from "react";
import { Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export interface BankFormState {
  bank_name: string;
  account_number: string;
  account_holder: string;
  branch: string;
}

interface BankAccountsModalProps {
  isOpen: boolean;
  onClose: () => void;
  bankAccounts: any[];
  newBank: BankFormState;
  setNewBank: React.Dispatch<React.SetStateAction<BankFormState>>;
  isSubmitting: boolean;
  onRegisterBank: (e: React.FormEvent) => void;
  onRequestDeleteBank: (id: string) => void;
  t: (key: string) => string;
}

export const BankAccountsModal = React.memo(function BankAccountsModal({
  isOpen,
  onClose,
  bankAccounts,
  newBank,
  setNewBank,
  isSubmitting,
  onRegisterBank,
  onRequestDeleteBank,
  t,
}: BankAccountsModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("Bank Accounts")}
      maxWidth="2xl"
      contentClassName="p-0"
    >
      <div className="p-5 sm:p-6 space-y-6 bg-white font-sans text-stone-900">
        {bankAccounts.length > 0 && (
          <div className="space-y-3 mb-6 border-b border-stone-100 pb-6">
            <h4 className="text-[10px] font-bold text-stone-500 uppercase tracking-widest">
              {t("Registered Accounts")}
            </h4>
            {bankAccounts.map((bank) => (
              <div
                key={bank.id}
                className="flex justify-between items-center p-4 bg-stone-50 border border-stone-200 rounded-xl"
              >
                <div>
                  <div className="text-sm font-bold text-stone-900">
                    {bank.bank_name}
                  </div>
                  <div className="text-[10px] font-bold font-mono text-stone-500 uppercase tracking-wider">
                    {bank.account_number} ({bank.account_holder})
                  </div>
                </div>
                <Button
                  size="icon-sm"
                  variant="danger_soft"
                  onClick={() => onRequestDeleteBank(bank.id)}
                  title="Delete Account"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={onRegisterBank} className="space-y-4">
          <h4 className="text-[10px] font-bold text-stone-500 uppercase tracking-widest">
            {t("Add New Account")}
          </h4>
          <Input
            label={t("Bank Name")}
            type="text"
            value={newBank.bank_name}
            onChange={(e) => setNewBank({ ...newBank, bank_name: e.target.value })}
            required
            placeholder="e.g. Bank Mandiri"
          />
          <Input
            label={t("Account Number")}
            type="text"
            value={newBank.account_number}
            onChange={(e) =>
              setNewBank({ ...newBank, account_number: e.target.value })
            }
            required
            className="font-mono tabular-nums"
          />
          <Input
            label={t("Account Holder")}
            type="text"
            value={newBank.account_holder}
            onChange={(e) =>
              setNewBank({ ...newBank, account_holder: e.target.value })
            }
            required
          />
          <Input
            label={t("Branch (Optional)")}
            type="text"
            value={newBank.branch}
            onChange={(e) => setNewBank({ ...newBank, branch: e.target.value })}
          />

          <div className="pt-4 flex justify-end">
            <Button type="submit" variant="primary" isLoading={isSubmitting}>
              {t("Save Account")}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
});
