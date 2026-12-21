import React from "react";
import { Layers } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { formatIDR } from "@/utils/format";

export interface HighVolumeProjectIndication {
  project_id: string;
  project_name: string;
  item_count: number;
  total_qty: number;
  total_cost: number;
}

interface ProcurementTopBannersProps {
  highVolumeProjectIndications: HighVolumeProjectIndication[];
  pendingWorkspaceDocs: any[];
  onApproveWorkspaceDoc: (docId: string) => void;
  onReviseWorkspaceDoc: (docId: string) => void;
}

export const ProcurementTopBanners = React.memo(function ProcurementTopBanners({
  highVolumeProjectIndications,
  pendingWorkspaceDocs,
  onApproveWorkspaceDoc,
  onReviseWorkspaceDoc,
}: ProcurementTopBannersProps) {
  return (
    <>
      {highVolumeProjectIndications.length > 0 && (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-3.5 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-stone-700 dark:text-stone-300">
            <Layers className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong className="text-stone-900 dark:text-stone-100">
                Active Procurement Waves ({highVolumeProjectIndications.length})
              </strong>{" "}
              — High-volume projects with staged material arrivals.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {highVolumeProjectIndications.slice(0, 3).map((ind) => (
              <span
                key={ind.project_id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs text-stone-700 dark:text-stone-200"
              >
                <span className="font-semibold truncate max-w-[160px]">
                  {ind.project_name}
                </span>
                <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                  {ind.item_count} items · {ind.total_qty.toLocaleString("en-US")} u
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {pendingWorkspaceDocs.length > 0 && (
        <div className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 p-4 rounded-xl shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-stone-900 dark:text-stone-100 text-xs uppercase tracking-wider">
              <span>
                Pending Workspace Approvals ({pendingWorkspaceDocs.length})
              </span>
            </div>
          </div>

          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {pendingWorkspaceDocs.map((doc) => (
              <div
                key={doc.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="font-mono font-bold text-stone-900 dark:text-stone-100">
                    {doc.document_code} - {doc.title}
                  </div>
                  <div className="text-[11px] text-stone-500 dark:text-stone-400">
                    Created by: {doc.created_by_name} ({doc.department}) · Type:{" "}
                    {doc.document_type}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="xs"
                    variant="success_soft"
                    onClick={() => onApproveWorkspaceDoc(doc.id)}
                  >
                    Approve
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => onReviseWorkspaceDoc(doc.id)}
                  >
                    Revision Note
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
});

export function buildPoEmailBody(doc: any): string {
  if (!doc) return "";
  const issueDate =
    doc.created_at || doc.date || doc.po_date
      ? new Date(
          doc.created_at || doc.date || doc.po_date
        ).toLocaleDateString("en-US", {
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      : "";
  const totalVal = doc.total_amount || doc.grand_total || doc.amount;
  const deliveryDate = doc.expected_delivery_date
    ? new Date(doc.expected_delivery_date).toLocaleDateString("en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;
  const itemCount =
    Array.isArray(doc.items) && doc.items.length > 0
      ? doc.items.length
      : null;

  return `Dear ${doc.supplier_name || "Supplier Partner"},

Warm regards,

Thank you for your continued partnership and collaboration with 𝗖𝗩 𝗕𝗮𝘁𝘂 𝗘𝗺𝗮𝘀 𝗚𝗿𝗼𝘂𝗽.

Please find attached our official 𝗣𝘂𝗿𝗰𝗵𝗮𝘀𝗲 𝗢𝗿𝗱𝗲𝗿 (𝗣𝗢) for our operational procurement requirements.

𝗢𝗿𝗱𝗲𝗿 𝗦𝘂𝗺𝗺𝗮𝗿𝘆:
• PO Reference No. : ${doc.po_number}${
    issueDate ? `\n• PO Issue Date    : ${issueDate}` : ""
  }${totalVal ? `\n• Total PO Value   : ${formatIDR(totalVal)}` : ""}${
    itemCount
      ? `\n• Total Line Items : ${itemCount} item(s) / service(s) (specifications attached)`
      : ""
  }${deliveryDate ? `\n• Target Delivery  : ${deliveryDate}` : ""}

𝗣𝗿𝗼𝗰𝗲𝘀𝘀𝗶𝗻𝗴 & 𝗗𝗲𝗹𝗶𝘃𝗲𝗿𝘆 𝗜𝗻𝘀𝘁𝗿𝘂𝗰𝘁𝗶𝗼𝗻𝘀:
Please process this order in accordance with the agreed specifications, quantities, and pricing terms. Ensure that your Delivery Order references this PO number upon arrival at our facility.

𝗡𝗲𝘅𝘁 𝗦𝘁𝗲𝗽𝘀:
Kindly confirm receipt of this Purchase Order and your estimated delivery readiness by replying to this email. Should there be any technical inquiries or delivery schedule coordination needed, please contact our Procurement team immediately.

Thank you for your attention, time, and cooperation.

Best regards,`;
}

import { launchManualMailtoWithSignature } from "@/shared/erp/manualEmailFallback";

export async function dispatchPoEmailClient(
  data: { to: string; subject: string; body: string },
  showToast: (msg: string, type?: any) => void,
) {
  const { copiedSignature } = await launchManualMailtoWithSignature({
    to: data.to,
    subject: data.subject,
    body: data.body,
    division: "procurement",
  });

  if (copiedSignature) {
    showToast(
      "Signature copied! Press Ctrl+V in your email client.",
      "success",
    );
  } else {
    showToast("Opening email client...", "success");
  }
}

