export function UserMessage({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-[18px] bg-bubble px-4 py-2.5 text-[14px] leading-[22px] break-words whitespace-pre-wrap">
        {content}
      </div>
    </div>
  )
}
