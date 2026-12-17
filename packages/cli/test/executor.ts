/********************************************************************************
 * Copyright (c) 2026 Contributors to the Eclipse Foundation
 *
 * See the NOTICE file(s) distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This program and the accompanying materials are made available under the
 * terms of the Eclipse Public License v. 2.0 which is available at
 * http://www.eclipse.org/legal/epl-2.0/, or the W3C Software Notice (2015-05-13)
 * and Document License, as applicable, available at
 * https://www.w3.org/Consortium/Legal/2015/copyright-software-and-document.
 *
 * SPDX-License-Identifier: EPL-2.0 OR W3C-20150513
 ********************************************************************************/

import { suite, test, timeout } from "@testdeck/mocha";
import { should, expect } from "chai";
import { Executor, WoTContext } from "../src/executor";
import { writeFileSync } from "fs";
import { Helpers } from "@node-wot/core";
import tmp from "tmp";

should();

@suite("Executor")
class ExecutorTest {
    private executor!: Executor;
    private basetTestFilePath!: string;
    private mockWoTContext!: WoTContext;

    static before() {
        tmp.setGracefulCleanup();
    }

    before() {
        this.executor = new Executor();
        this.mockWoTContext = {
            // We are not using WoT inside this testing scripts
            runtime: {} as typeof WoT,
            helpers: {} as Helpers,
        };
    }

    after() {}

    @test async "should execute JavaScript file"() {
        const scriptContent = "module.exports = 'test result';";
        const testFile = tmp.fileSync({ postfix: ".js" }).name;
        writeFileSync(testFile, scriptContent);

        const result = await this.executor.exec(testFile, this.mockWoTContext);

        expect(result).to.equal("test result");
    }

    @test async "should have WoT defined"() {
        const scriptContent = "module.exports = typeof global.WoT !== 'undefined';";
        const testFile = tmp.fileSync({ postfix: ".js" }).name;
        writeFileSync(testFile, scriptContent);

        const result = await this.executor.exec(testFile, this.mockWoTContext);

        expect(result).to.be.true;
    }

    @test async "should handle module exports"() {
        const scriptContent = "module.exports = { message: 'hello' };";
        const testFile = tmp.fileSync({ postfix: ".js" }).name;
        writeFileSync(testFile, scriptContent);

        const result = await this.executor.exec(testFile, this.mockWoTContext);

        expect(result).to.have.property("message", "hello");
    }

    @test(timeout(4000)) async "should detect TypeScript files by .ts extension"() {
        const scriptContent = "export const value: number = 42;";
        const testFile = tmp.fileSync({ postfix: ".ts" }).name;
        writeFileSync(testFile, scriptContent);

        const { value } = (await this.executor.exec(testFile, this.mockWoTContext)) as {
            value: number;
        };

        expect(value).to.be.eq(42);
    }

    @test async "should handle .mjs files as ES modules"() {
        const filePath = tmp.fileSync({ postfix: ".mjs" }).name;
        const scriptContent = "export const value = 'es module';";
        writeFileSync(filePath, scriptContent);

        const { value } = (await this.executor.exec(filePath, this.mockWoTContext)) as { value: string };
        expect(value).to.be.eq("es module");
    }
}
