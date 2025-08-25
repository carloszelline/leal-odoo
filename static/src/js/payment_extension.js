/** @odoo-module **/

console.log("[LEAL] Cargando módulo payment_extension.js");

import { PaymentScreen } from "@point_of_sale/app/screens/payment_screen/payment_screen";
import { patch } from "@web/core/utils/patch";
import { OTPInputPopup } from "./otp_input_popup";
import { _t } from "@web/core/l10n/translation";
import { isRefund, refundAction } from "./payment_utils";
import { validateToken, validateCustomer, calculateAuthValue, validateIfExistsOTP, renewOtp } from "./payment_utils";
import { onWillStart } from "@odoo/owl";

console.log("[LEAL] Imports completados, aplicando patch a PaymentScreen");

patch(PaymentScreen.prototype, {
    setup() {
        super.setup();

        // Usar el servicio RPC de Odoo 18
        this.rpc = this.env.services.rpc;

        onWillStart(async () => {
            console.log("[LEAL] PaymentScreen onWillStart ejecutándose...");
            try {
                console.log("[LEAL] Intentando llamada RPC a leal.user.config");
                const result = await this.rpc("/web/dataset/call_kw", {
                    model: "leal.user.config",
                    method: "search_read",
                    args: [[['config_key', '=', 'redencion_abierta']]],
                    kwargs: { fields: ['config_value_int'], limit: 1 }
                });
                console.log("[LEAL] Resultado de RPC:", result);
                const config = result && result[0];
                // Si redencion_abierta es 0, marcar que no se debe mostrar el método de pago Leal.
                if (config && config.config_value_int === 0) {
                    console.log("[LEAL] Configuración redencion_abierta es 0, ocultando método de pago Leal");
                    this.hideLealPayment = true;
                } else {
                    console.log("[LEAL] Configuración redencion_abierta no es 0 o no existe, mostrando método de pago Leal");
                }
            } catch (error) {
                console.error("[LEAL] Error al verificar la configuración de redención abierta:", error);
            }
        });
    },

    get paymentMethods() {
        const allPaymentMethods = super.paymentMethods;
        console.log("[LEAL] getter paymentMethods ejecutándose. hideLealPayment:", this.hideLealPayment);
        console.log("[LEAL] Métodos de pago disponibles:", allPaymentMethods.map(m => m.name));

        // Si hideLealPayment está activo, excluir el método de pago 'Leal'
        if (this.hideLealPayment) {
            const filteredMethods = allPaymentMethods.filter(method => {
                const methodName = method.name.toLowerCase();
                return methodName !== 'leal' && method.journal?.code?.toLowerCase() !== 'leal';
            });
            console.log("[LEAL] Métodos de pago después del filtro:", filteredMethods.map(m => m.name));
            return filteredMethods;
        }

        console.log("[LEAL] Retornando todos los métodos de pago sin filtrar");
        return allPaymentMethods;
    },

    // Sobrescribir el método validateOrder para incluir lógica de redención Leal
    async validateOrder(isForceValidate) {
        const order = this.pos.get_order();
        const orderlines = order.get_orderlines();

        //Lógica para la anulación Leal
        if (isRefund(order)) {
            refundAction(order, this.env);
            super.validateOrder(isForceValidate);
            return;
        }

        const hasLealProducts = orderlines.some(line => line.get_leal_redeem_data());

        // Si hay productos de Leal, validar configuración de facturas en $0
        if (hasLealProducts) {
            const orderTotal = order.get_total_with_tax();

            if (orderTotal === 0) {
                try {
                    const lealConfig = await this.rpc("/web/dataset/call_kw", {
                        model: "leal.api.settings",
                        method: "search_read",
                        args: [[['active', '=', true]]],
                        kwargs: {
                            fields: ['allow_zero_invoices'],
                            limit: 1
                        }
                    });

                    if (lealConfig && lealConfig.length > 0) {
                        if (!lealConfig[0].allow_zero_invoices) {
                            this.env.services.notification.add(
                                "No se pueden crear facturas en $0 para productos Leal. Configure esta opción en Configuración → Técnico → Leal API settings.",
                                { type: 'danger' }
                            );
                            return;
                        }
                    } else {
                        this.env.services.notification.add(
                            "No se encontró configuración de Leal. No se puede procesar la orden.",
                            { type: 'danger' }
                        );
                        return;
                    }
                } catch (error) {
                    this.env.services.notification.add(
                        "Error al verificar configuración de Leal. No se puede procesar la orden.",
                        { type: 'danger' }
                    );
                    return;
                }
            }
            let commerceData = null;
            try {
                const commerce = await this.rpc("/web/dataset/call_kw", {
                    model: "leal.user.data",
                    method: "search_read",
                    args: [[['activo', '=', true]]],
                    kwargs: {
                        fields: ['uid_cms', 'id_comercio', 'nombre_comercio', 'id_sucursal', 'tiene_otp'],
                        limit: 1
                    }
                });
                commerceData = commerce[0] || null;
            } catch (error) {
                this.env.services.notification.add(
                    "No se pudo obtener la información del comercio para la redención Leal",
                    { type: 'warning' }
                );
            }
            // if (commerceData?.tiene_otp) {
            for (const orderline of orderlines) {
                if (orderline.get_leal_redeem_data()) {
                    const product = orderline.get_leal_redeem_data();
                    if (product.redimido) {
                        continue;
                    }
                    let otp_value = product.otp_value;
                    let redeemResponse = null;
                    if (commerceData?.tiene_otp && !otp_value) {
                        this.env.services.notification.add(
                            "Código OTP requerido para completar la redención Leal",
                            { type: 'warning' }
                        );
                        return;
                    }
                    let data_redencion = null;

                    //Validación si el comercio tiene OTP activo
                    if (product.codigo_premio === 'DISC_LEAL') {
                        data_redencion = {
                            "id_comercio": commerceData.id_comercio,
                            "id_externo": String(this.pos.config.id),
                            "uid": product.uid_customer,
                            "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                            "valor": product.id_premio,
                        };
                        if (commerceData?.tiene_otp) {
                            data_redencion.OTP = otp_value;
                        }
                    }
                    else {
                        data_redencion = {
                            "id_comercio": commerceData.id_comercio,
                            "id_externo": String(this.pos.config.id),
                            "uid": product.uid_customer,
                            "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                            "id_premio": product.id_premio,
                        };
                        if (commerceData?.tiene_otp) {
                            data_redencion.OTP = otp_value;
                        }
                    }
                    try {
                        redeemResponse = await this.rpc("/web/dataset/call_kw", {
                            model: "leal.api.settings",
                            method: "redeem_points",
                            args: [data_redencion],
                            kwargs: {}
                        });
                    } catch (error) {
                        redeemResponse = {
                            code: 999,
                            message: "Error al comunicarse con el servidor de redención: " + (error.message || error)
                        };

                        this.env.services.notification.add(
                            "Error al comunicarse con el servidor de redención",
                            { type: 'danger' }
                        );
                    }

                    try {
                        await this.rpc("/web/dataset/call_kw", {
                            model: "leal.redeem.response",
                            method: "create_from_response",
                            args: [redeemResponse, {
                                uid_customer: product.uid_customer,
                                id_premio: product.id_premio,
                                codigo_premio: product.codigo_premio,
                                valor_redencion: orderline.get_price_with_tax(),
                                id_comercio: commerceData.id_comercio,
                                id_sucursal: commerceData.id_sucursal,
                                odoo_ticket_code: order.ticketCode,
                                odoo_product_id: orderline.product.id,
                                no_factura: order.name
                            }],
                            kwargs: {}
                        });
                    } catch (saveError) {
                        console.error("Error al guardar respuesta de redención:", saveError);
                    }

                    if (redeemResponse.code === 109) {
                        const { confirmed, payload } = await this.env.services.dialog.add(OTPInputPopup, {
                            title: _t("Código OTP inválido"),
                            body: _t("El código OTP ingresado no es válido. Por favor, ingréselo nuevamente."),
                            confirmText: _t("Validar"),
                            resendText: _t("Reenviar"),
                            cancelText: _t("Cancelar")
                        });
                        if (!confirmed || !payload?.inputValue) {
                            this.env.services.notification.add(
                                "Código OTP requerido para completar la redención Leal",
                                { type: 'warning' }
                            );
                            return;
                        }
                        otp_value = payload.inputValue;
                        product.otp_value = otp_value;
                        product.redimido = false;
                        orderline.set_leal_redeem_data(product);
                        this.validateOrder(isForceValidate);
                    }
                    if (redeemResponse.code !== 100) {
                        this.env.services.notification.add(
                            `No fue posible redimir los puntos: ${redeemResponse.message || 'Error desconocido'}`,
                            { type: 'danger' }
                        );
                        return;
                    }
                    product.redimido = true;
                    orderline.set_leal_redeem_data(product);
                    console.log("Redención exitosa:", redeemResponse);
                    this.env.services.notification.add(
                        "Puntos redimidos exitosamente",
                        { type: 'success' }
                    );
                }
            }
            // }
            localStorage.removeItem("_leal_redeem_data");
        }

        const hasLealPayment = order.get_paymentlines().some(line => line.get_leal_redeem_data());
        if (hasLealPayment) {
            const paymentLines = order.get_paymentlines();
            for (const paymentLine of paymentLines) {
                if (paymentLine.get_leal_redeem_data()) {
                    const lealData = paymentLine.get_leal_redeem_data();
                    if (lealData.redimido) {
                        continue;
                    }
                    const montoRedimir = lealData.id_premio || 0;
                    if (montoRedimir <= 0) {
                        this.env.services.notification.add(
                            "Debe ingresar un monto válido para redimir puntos Leal",
                            { type: 'warning' }
                        );
                        return;
                    }

                    const data_redencion = {
                        "id_comercio": lealData.id_comercio,
                        "id_externo": String(this.pos.config.id),
                        "uid": lealData.uid_customer,
                        "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                        "valor": lealData.id_premio
                    };
                    console.log("lealData", lealData);
                    if (lealData.otp_value != null) {
                        data_redencion.OTP = lealData.otp_value;
                    }

                    let redeeemFlag = false;
                    while (!redeeemFlag) {
                        console.log("Datos de redención:", data_redencion);
                        const redeemResponse = await this.rpc("/web/dataset/call_kw", {
                            model: "leal.api.settings",
                            method: "redeem_points",
                            args: [data_redencion],
                            kwargs: {}
                        });
                        console.log("Respuesta de redención:", redeemResponse);
                        if (redeemResponse.code !== 100) {
                            const newData = await renewOtp(this.env, data_redencion)
                            data_redencion.OTP = newData.OTP;
                        }
                        else {
                            redeeemFlag = true;
                            lealData.redimido = true;
                            paymentLine.set_leal_redeem_data(lealData);
                            this.env.services.notification.add(
                                "Puntos redimidos exitosamente",
                                { type: 'success' }
                            );

                            try {
                                await this.rpc("/web/dataset/call_kw", {
                                    model: "leal.redeem.response",
                                    method: "create_from_response",
                                    args: [redeemResponse, {
                                        uid_customer: lealData.uid_customer,
                                        id_premio: lealData.id_premio,
                                        codigo_premio: lealData.codigo_premio || '',
                                        valor_redencion: lealData.id_premio,
                                        id_comercio: lealData.id_comercio,
                                        id_sucursal: lealData.id_sucursal,
                                        odoo_ticket_code: order.ticketCode,
                                        odoo_product_id: null,
                                        no_factura: order.name
                                    }],
                                    kwargs: {}
                                });
                            } catch (saveError) {
                                console.error("Error al guardar respuesta de redención:", saveError);
                            }
                        }
                    }
                }
            }
        }

        return super.validateOrder(isForceValidate);
    },
    // Método para agregar una nueva línea de pago leal
    // Validar si el comercio permite redención abierta
    // Si no, mostrar mensaje de error y no agregar la línea de pago
    async addNewPaymentLine(paymentMethod) {
        const order = this.pos.get_order();

        // Si es un reembolso, permitir agregar la línea de pago sin las validaciones de Leal.
        if (isRefund(order)) {
            super.addNewPaymentLine(paymentMethod);
            return;
        }

        // Si el método de pago es 'Leal', validar redencion_abierta
        if (paymentMethod.name.toLowerCase() === 'leal' || paymentMethod.code === 'leal') {
            try {
                const result = await this.rpc("/web/dataset/call_kw", {
                    model: "leal.user.config",
                    method: "search_read",
                    args: [[['config_key', '=', 'redencion_abierta']]],
                    kwargs: {}
                });

                const config = result && result[0];
                if (!config || config.config_value_int === 0) {
                    this.env.services.notification.add(
                        "No está permitido usar el método de pago Leal en este comercio.",
                        { type: 'danger' }
                    );
                    return;
                }

                // Si está permitido, continuar con el flujo normal de compra
                const token = await validateToken(this.env);
                if (!token) {
                    // La notificación ya se muestra dentro de validateToken
                    return;
                }

                const customer = await validateCustomer(this.env, order);
                if (!customer) {
                    // La notificación ya se muestra dentro de validateCustomer
                    return;
                }

                const amountToRedeem = await calculateAuthValue(this.env, customer);
                if (amountToRedeem === undefined || amountToRedeem <= 0) {
                    // El usuario canceló o el monto es inválido
                    return;
                }

                await validateIfExistsOTP(this.env, customer, amountToRedeem);

            } catch (error) {
                console.error("Error en el flujo de pago Leal:", error);
                this.env.services.notification.add(
                    "Ocurrió un error al procesar el pago con Leal.",
                    { type: 'danger' }
                );
            }
            return; // Detener la ejecución para no llamar a super.addNewPaymentLine dos veces
        }

        // Para cualquier otro método de pago, usar el comportamiento por defecto.
        super.addNewPaymentLine(paymentMethod);
    }
});
