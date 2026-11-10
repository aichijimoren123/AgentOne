export function UserMessage({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-[18px] bg-bubble px-4 py-2.5 text-[15px] leading-relaxed break-words whitespace-pre-wrap">
        {content}
      </div>
    </div>
  )
}
