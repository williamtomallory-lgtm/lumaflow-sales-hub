"use client";
import { Download, FileText } from "lucide-react";
import type { WorkRun } from "@/lib/contracts/work-run";
import { workArtifacts, workArtifactUrl } from "@/lib/contracts/work-artifact";
import styles from "./work-file-artifacts.module.css";

export function WorkFileArtifacts({ run }: { run?: WorkRun }) {
  const files = workArtifacts(run);
  if (!run || !files.length) return null;
  return <section className={styles.files} aria-label="任务文件">{run.outcome?.verdict === "partial" && <p role="status">任务尚未完成，请核对文件内容和未完成项。</p>}{files.map((file) => <div className={styles.file} key={file.path}>
    <FileText size={23} /><span className={styles.name}>{file.name}</span>
    <a href={workArtifactUrl(run, file)} target="_blank" rel="noopener noreferrer">{file.name.toLowerCase().endsWith(".pdf") ? "打开 PDF" : "打开文件"}</a>
    <a href={workArtifactUrl(run, file, true)} download aria-label={`下载 ${file.name}`}><Download size={15} />下载</a>
  </div>)}</section>;
}
