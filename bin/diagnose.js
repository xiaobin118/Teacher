#!/usr/bin/env node
import { diagnose } from '../src/adapters/diagnose.js'
import { localTeacher } from '../src/local.js'
import { publicError } from '../src/service.js'

const args = process.argv.slice(2)
if (!args.length || (args.length === 1 && args[0] === '--help')) {
  console.log(`node bin/diagnose.js <courseId> <sessionId> <topic> <item-uuid> --send-question-and-answer

设置 TEACHER_API_URL（完整 HTTPS Chat Completions 地址）、TEACHER_API_KEY 和 TEACHER_API_MODEL。
用 reasoning_pending 核对当前主题最早一条已共享的待处理记录。
此命令会将这条记录的问题和回答发送给指定服务商一次。建议保存后由你复核。`)
} else {
  try {
    const [courseId, sessionId, topic, id, flag] = args
    const sendQuestionAndAnswer = args.length === 5 && flag === '--send-question-and-answer'
    const result = await diagnose(localTeacher(), { courseId, sessionId, topic, id, sendQuestionAndAnswer })
    console.log(JSON.stringify(result))
  } catch (error) {
    console.error(JSON.stringify(publicError(error)))
    process.exitCode = 1
  }
}
