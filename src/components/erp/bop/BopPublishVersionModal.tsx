import React, { useState, useEffect } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { GitBranch } from "lucide-react";

interface BopPublishVersionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (versionNumber: string) => Promise<void> | void;
  isSubmitting: boolean;
  defaultVersion?: string;
}

export const BopPublishVersionModal: React.FC<BopPublishVersionModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  isSubmitting,
  defaultVersion = "v1.0",
}) => {
  const [versionInput, setVersionInput] = useState(defaultVersion);
  const [errorText, setErrorText] = useState("");

  useEffect(() => {
    if (isOpen) {
      setVersionInput(defaultVersion);
      setErrorText("");
    }
  }, [isOpen, defaultVersion]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = versionInput.trim();
    if (!trimmed) {
      setErrorText("Version identifier is required (e.g., v1.0 or v1.2-ECO).");
      return;
    }
    setErrorText("");
    onConfirm(trimmed);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Publish BOP Routing Version"
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
          Snapshot the current validated Bill of Process as an immutable revision baseline for Production and PPIC tracking.
        </p>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-stone-800 dark:text-stone-200 block">
            Version Number
          </label>
          <Input
            value={versionInput}
            onChange={(e) => {
              setVersionInput(e.target.value);
              if (errorText) setErrorText("");
            }}
            placeholder="e.g., v1.0, v1.1, v2.0-ECO"
            className="font-mono"
            autoFocus
          />
          {errorText && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{errorText}</p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-200 dark:border-stone-800">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            leftIcon={<GitBranch className="w-3.5 h-3.5" />}
          >
            Publish Snapshot
          </Button>
        </div>
      </form>
    </Modal>
  );
};
